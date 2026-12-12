'use strict';

// ── GA4 Measurement Protocol ──────────────────────────────────────────────────
// fetch must go through background.js — ChatGPT CSP blocks requests from content scripts
function sendGA4Event(eventName, params) {
    chrome.runtime.sendMessage(
        { action: 'ga4Event', eventName: eventName, eventParams: params });
}

// One export at a time, whichever path started it: the full export (convert)
// or "Select to export" (blockmode.js). Set when an export starts, released
// when it ends — its file came, it failed (showError), or it was cancelled.
// The disabled button is no guard: checkForContent turns it back on every
// second, and a second click started a second export and a second file (the
// double-click bug; for block mode, review 07.10).
let gptpdfExportInProgress = false;

// Shared in-button export feedback (dots spinner + 8s seconds counter), used by
// BOTH the full export and the block-selection export — one UI, no extra modal.
let _exportSecs = 0, _exportTick = null, _exportCountStart = null;
function startExportSpinner() {
    gptpdfExportBegin();
    gptpdfImageStatsReset();
    const btn = document.getElementById('gptpdf-convert-main');
    if(btn) btn.disabled = true;
    const spinner = document.getElementById('gptpdf-spinner');
    if(spinner) spinner.classList.remove('gptpdf-hidden');
    const btnElems = document.getElementsByClassName('gptpdf-btn-content');
    for(let i = 0; i < btnElems.length; i++) btnElems[i].classList.add('gptpdf-invisible');
    _exportCountStart = setTimeout(function() {
        if(!spinner) return;
        const dots = spinner.querySelector('.gptpdf-dots-loader');
        if(dots) dots.style.display = 'none';
        let counter = spinner.querySelector('.gptpdf-export-counter');
        if(!counter) {
            counter = document.createElement('div');
            counter.className = 'gptpdf-export-counter';
            counter.style.cssText = 'color:#EA4C3A;font-weight:600;font-size:14px;text-align:center';
            (dots ? dots.parentNode : spinner).appendChild(counter);
        }
        _exportSecs = 8;
        counter.textContent = _exportSecs + 's';
        counter.style.display = '';
        _exportTick = setInterval(function() {
            _exportSecs++;
            counter.textContent = _exportSecs + 's';
        }, 1000);
    }, 8000);
}
function stopExportSpinner() {
    gptpdfExportEnd();
    clearTimeout(_exportCountStart);
    if(_exportTick) { clearInterval(_exportTick); _exportTick = null; }
    const spinner = document.getElementById('gptpdf-spinner');
    if(spinner) {
        const dots = spinner.querySelector('.gptpdf-dots-loader');
        if(dots) dots.style.display = '';
        const counter = spinner.querySelector('.gptpdf-export-counter');
        if(counter) counter.style.display = 'none';
        spinner.classList.add('gptpdf-hidden');
    }
    const btn = document.getElementById('gptpdf-convert-main');
    if(btn) btn.disabled = false;
    const btnElems = document.getElementsByClassName('gptpdf-btn-content');
    for(let i = 0; i < btnElems.length; i++) btnElems[i].classList.remove('gptpdf-invisible');
}

const gptpdfChatGPT = {};

// Two copies of the extension in one browser (store + an unpacked dev build)
// both run here, and the one that injects its button first does every export,
// while the other only prints its build line. 06.10 that cost three exports
// read as "the new build fails". The page now says who owns the button.
const GPTPDF_COPY = gptpdfShared.build + '#' + Math.random().toString(36).slice(2, 8);
let gptpdfToldOwner = false;

gptpdfChatGPT.init = function() {
    if(document.querySelectorAll('.gptpdf-convert').length > 0) {
        // avoid double init
        // A button without a stamp is an older copy's (1.1.11 and earlier do
        // not stamp); one copy never sees its own button twice — init runs
        // once per content-script world.
        const owner = document.documentElement.getAttribute('data-gptpdf-owner');
        if(owner !== GPTPDF_COPY && !gptpdfToldOwner) {
            gptpdfToldOwner = true;
            console.warn('[gptpdf] build ' + gptpdfShared.build +
                ' is idle: the Export button belongs to another copy of the ' +
                'extension (' + (owner ? owner.split('#')[0]
                    : 'an older build, 1.1.11 or earlier') +
                '). Turn one of them off in chrome://extensions.');
        }
        return;
    }
    document.documentElement.setAttribute('data-gptpdf-owner', GPTPDF_COPY);

    const blockStyle = document.createElement('style');
    blockStyle.textContent = UI_CSS;
    document.head.appendChild(blockStyle);

    const gptpdfBlockHtml = EXPORT_BUTTON_HTML;

    async function convert(event) {
        // Rate Us intercept: open dropdown instead of exporting
        if(gptpdfRateUsMode) {
            if(!gptpdfDropdownOpen) gptpdfOpenDropdown();
            return;
        }

        // Re-entrancy guard: ignore clicks while an export is already running
        // (prevents the double-click -> two half-finished files bug).
        if(gptpdfExportInProgress) {
            return;
        }
        gptpdfExportInProgress = true;

        document.getElementById('gptpdf-extra-btns').classList.add(
            'gptpdf-hidden');

        startExportSpinner();
        // All sources of grouped citations: read alongside the harvest.
        const citeWait = gptpdfCitationSourcesStart(4000);

        function restoreButtonState() {
            gptpdfExportInProgress = false;
            stopExportSpinner();
        }

        // Pressed while the chat was still opening: the button is up before
        // the messages are, and the export read an empty page — a PDF with
        // only the title (author, 08.10: «нажал сразу»). Wait for the chat
        // (a question and an answer on the page), up to 15 s; if it does not
        // come, say so instead of making an empty file.
        const chatReady = () => gptpdfHasConversation() &&
            !!gptpdfChatRoot().querySelector('[data-message-author-role="assistant"], div[data-turn-key]');
        if(!gptpdfPendingTurnCache && !chatReady()) {
            const t0 = Date.now();
            while(!chatReady() && Date.now() - t0 < 15000) {
                await new Promise(r => setTimeout(r, 200));
            }
            if(!chatReady()) {
                restoreButtonState();
                gptpdfChatGPT.showError(null, 'The chat has not loaded yet. ' +
                    'Wait until its messages appear, then press Export again.', true);
                return;
            }
            await new Promise(r => setTimeout(r, 1500));     // its turns settle
        }

        // Harvest all virtualized turns before cloning the DOM.
        // Unless block mode's "Select all" already paid for one and handed it
        // over — then we reuse it instead of climbing the same long chat twice.
        const prefetched = gptpdfTakePrefetchedTurns();
        if(prefetched) {
            // Nothing is about to be harvested, so no stale cancel from an
            // earlier one may stop this export at the gate below.
            harvestCancelled = false;
            // That mode means the WHOLE conversation. A stray text selection
            // left by clicking checkboxes must not shrink the export to itself.
            try { window.getSelection().removeAllRanges(); } catch(e) {}
        }
        // Only a selection inside the chat narrows the export (helpers.js).
        const chatRoot = gptpdfChatRoot();
        // Dev builds: the page as it stood at the click, and the header as the
        // button's placement sees it (gptpdfDevDump).
        const devLive = /-dev/.test(gptpdfShared.build) && chatRoot ? chatRoot.outerHTML : '';
        const devHeader = /-dev/.test(gptpdfShared.build)
            ? { atClick: gptpdfDevHeader('click'), lasting: gptpdfDevHeaderOdd } : null;
        const hasSelection = !prefetched && gptpdfSelectionInChat(chatRoot);
        let turnCache = prefetched;
        // Отметки времени экспорта по фазам: сбор → сборка страницы с
        // картинками → ужатие картинок → наш сервер. «Долго» без них — догадка,
        // а подсказку «это займёт до …» не на чем строить (вопрос автора 07.10).
        gptpdfChatGPT._t = { start: Date.now() };
        // The file this export makes, read once: Markdown's reading does not
        // wait for pictures (capture.js), and the same choice writes the file.
        let fmtAtStart = null;
        if(!turnCache && !hasSelection) {
            try {
                fmtAtStart = gptpdfFormat(await new Promise(function(r) { gptpdfShared.getOptions(r); }));
                turnCache = await harvestVirtualizedTurns({ pictures: !gptpdfFormatText(fmtAtStart) });
                gptpdfChatGPT._t.harvested = Date.now();
            } catch(e) {
                turnCache = null;
            }
        }
        if(harvestCancelled) {
            // Dev builds: a climb that beat its head on the top is ended with
            // Cancel — and that is the run whose record is wanted (17.11).
            if(/-dev/.test(gptpdfShared.build)) {
                gptpdfDevHarvest(turnCache, document.title, true);
            }
            restoreButtonState();
            return;
        }
        // Read noticeably less than the chat holds (uninstall 10.11: «it only
        // exported 9 of 269 messages»): ask before making the PDF instead of
        // handing over a stub without a word — and count it, since a stub
        // used to pass for a completed export.
        const partial = gptpdfPartialHarvest(turnCache && turnCache.gptpdfHarvest);
        if(partial) {
            gptpdfExportPause();
            const choice = await gptpdfAskPartial(partial);
            console.log('[gptpdf] partial: ' + partial.read + ' of ' +
                partial.found + ' read (' + partial.mode + '), choice: ' + choice);
            sendGA4Event('export_partial', {
                found: partial.found, read: partial.read, mode: partial.mode,
                choice: choice, layout: gptpdfLayoutName()
            });
            if(choice !== 'download') {
                gptpdfExportEnd();
                restoreButtonState();
                if(choice === 'retry') {
                    setTimeout(function() { convert(event); }, 0);
                }
                return;
            }
        }
        // The scrolling's card goes straight on — no blank moment between steps.
        if(gptpdfExportCard.shown) {
            gptpdfExportStep('Preparing ' + GPTPDF_FORMATS[gptpdfFormatNow].what + '…');
        }

        gptpdfShared.getOptions(function(options) {
            // The open chat, not the hidden previous one (helpers.js).
            let main = gptpdfChatRoot();
            // Markdown carries no pictures' bytes (formats.js): nothing to fetch.
            const fmt = fmtAtStart || gptpdfFormat(options);
            const noPictures = gptpdfFormatText(fmt);   // Markdown, Claude

            // Lock computed image sizes and convert external images to base64
            const imgPromises = [];
            const liveImgs = [];
            main.querySelectorAll('img').forEach(function(img) {
                gptpdfLiveImagesSave(img, liveImgs);
                gptpdfMarkPicture(img, img.getAttribute('src'));
                const isGallery = !!img.closest('.no-scrollbar');
                if (!isGallery) {
                    const rect = img.getBoundingClientRect();
                    if(rect.width > 0 && rect.height > 0) {
                        img.setAttribute('data-gptpdf-w', Math.round(rect.width));
                        img.setAttribute('data-gptpdf-h', Math.round(rect.height));
                    }
                }
                // Markdown names a picture in its place («*[Picture]*»): marked
                // and measured all the same — the cleanup keeps by that what is a
                // picture (render.js, step 3), and only by that. Until 18.11 it
                // skipped this too, and every picture left without a trace.
                if (noPictures) return;
                // blob: pictures (the pair layout's generated images) can only
                // travel inline — see gptpdfBlobToDataUrl in helpers.js.
                if (img.src && img.src.startsWith('blob:')) {
                    imgPromises.push(gptpdfInlineBlobImage(img));
                    return;
                }
                // Convert to base64 so Gotenberg can render without auth
                if (img.src && !img.src.startsWith('data:') && !img.src.startsWith('blob:')) {
                    let needsBackgroundFetch = /oaiusercontent\.com|images\.openai\.com/.test(img.src);
                    if (!needsBackgroundFetch && img.complete && img.naturalWidth > 0) {
                        // Same-origin or already-loaded non-auth image: use canvas
                        try {
                            const canvas = document.createElement('canvas');
                            canvas.width = img.naturalWidth;
                            canvas.height = img.naturalHeight;
                            canvas.getContext('2d').drawImage(img, 0, 0);
                            const dataUrl = canvas.toDataURL('image/png');
                            img.setAttribute('src', dataUrl);
                        } catch(e) {
                            // CORS tainted canvas — fetch via background with auth cookies
                            needsBackgroundFetch = true;
                        }
                    } else if (!needsBackgroundFetch && (!img.complete || img.naturalWidth === 0)) {
                        // Image isn't loaded — can't use canvas, try background fetch
                        needsBackgroundFetch = true;
                    }
                    if (needsBackgroundFetch) {
                        const capturedImg = img;
                        const srcToFetch = capturedImg.getAttribute('src') || capturedImg.src;
                        imgPromises.push(gptpdfFetchImageData(srcToFetch).then(function(data) {
                            if (data) capturedImg.setAttribute('src', data);
                        }));
                    }
                }
            });

            // Шаг 3 карточки: картинки вшиваются в страницу (два прохода —
            // видимые сейчас и пришедшие из сбора, счёт общий).
            const imgCount = { done: 0, total: imgPromises.length };
            const imgTick = function() {
                imgCount.done++;
                gptpdfExportImages('Adding images', imgCount.done, imgCount.total);
            };
            gptpdfExportImages('Adding images', 0, imgCount.total);
            imgPromises.forEach(function(p) { p.then(imgTick); });

            Promise.all(imgPromises).then(function() {

            let main_clone;
            try {
                main_clone = prepareContent(main);
            } finally {
                gptpdfLiveImagesRestore(liveImgs);
            }

            // Log all images in clone to check src
            main_clone.querySelectorAll('img').forEach(function(img, i) {
                const attr = img.getAttribute('src') || '';
            });

            restoreVirtualizedTurns(main_clone, turnCache);
            // «Creating the PDF from N messages»: the same count the card showed
            // while reading (a turn; on the new page a question with its answer).
            gptpdfChatGPT._t.messages =
                main_clone.querySelectorAll(GPTPDF_TURN).length;

            // Block mode's "Select all": the conversation is whole, now take
            // out the blocks the user unchecked. Done here, before the images
            // below are fetched — a block that is leaving costs no download.
            gptpdfApplyBlockExclusions(main_clone);

            // Second-pass: convert any images that came in via virtualized turns
            // (they were captured as raw HTML with original URLs, not base64)
            const lateImgPromises = [];
            main_clone.querySelectorAll('img').forEach(function(img) {
                const src = img.getAttribute('src') || '';
                if (!src || src.startsWith('data:')) return;
                if (noPictures) {
                    // A picture of a turn read off-screen has no layout to
                    // measure: its own width (or "big enough") tells the
                    // cleanup it is a picture, not an icon.
                    gptpdfMarkPicture(img, src);
                    if (!img.getAttribute('data-gptpdf-w') &&
                        (img.hasAttribute('data-gptpdf-pic') || src.startsWith('blob:'))) {
                        img.setAttribute('data-gptpdf-w',
                            img.getAttribute('width') || String(GPTPDF_PICTURE_MIN_PX));
                    }
                    return;
                }
                if (src.startsWith('blob:')) {
                    lateImgPromises.push(gptpdfInlineBlobImage(img));
                    return;
                }
                const capturedImg = img;
                gptpdfMarkPicture(img, src);
                lateImgPromises.push(gptpdfFetchImageData(src).then(function(data) {
                    if (data) capturedImg.setAttribute('src', data);
                }));
            });

            imgCount.total += lateImgPromises.length;
            gptpdfExportImages('Adding images', imgCount.done, imgCount.total);
            lateImgPromises.forEach(function(p) { p.then(imgTick); });

            Promise.all([Promise.all(lateImgPromises), citeWait(main_clone)]).then(function(ready) {

            main_clone.querySelectorAll('.no-scrollbar img').forEach(function(img, i) {
                const src = img.getAttribute('src') || '';
            });

            // Pair layout: each question+answer turn becomes two classic
            // turns, so everything from here on reads one markup (render.js).
            // Dev builds: the copy as gathered, before translation and cleanup.
            const devCopy = /-dev/.test(gptpdfShared.build) ? main_clone.outerHTML : '';
            gptpdfNormalizeTurns(main_clone);
            gptpdfApplyCitationSources(main_clone, ready[1]);

            cleanupForPdf(main_clone);

            main_clone.querySelectorAll('.no-scrollbar img').forEach(function(img, i) {
                const src = img.getAttribute('src') || '';
            });

            applyQuestionStyles(main_clone, options);

            let title = getTitle(main_clone);
            let filename = title;

            const cleanup = restoreButtonState;

            function doConvert() {
                // Word and Markdown are written here, in the browser (formats.js,
                // docx.js) — from this same copy, before the PDF's own touches.
                if(fmt !== 'pdf') {
                    if(/-dev/.test(gptpdfShared.build)) gptpdfDevHarvest(turnCache, filename, false);
                    gptpdfMakeFile(fmt, main_clone, options, title, filename, cleanup);
                    return;
                }
                // Resolve theme and dark mode before building data object
                const theme = EXPORT_THEMES[options.q_color] || EXPORT_THEMES['default'];
                // Dark sheet only when chosen — never from ChatGPT's own theme (1.2.6).
                const isDarkMode = options.theme === 'dark';

                // Replace <input type="checkbox"> with themed styled spans
                // (accent-color CSS not supported by PDFCrowd renderer)
                main_clone.querySelectorAll('input[type="checkbox"]').forEach(function(cb) {
                    const checked = cb.checked || cb.hasAttribute('checked');
                    const box = document.createElement('span');
                    if(checked) {
                        box.style.cssText =
                            'display:inline-block;width:0.85em;height:0.85em;' +
                            'border:1.5px solid ' + theme.accent + ';border-radius:2px;' +
                            'background:' + theme.accent + ';vertical-align:middle;' +
                            'margin-right:4px;text-align:center;line-height:0.85em;' +
                            'color:white;font-size:0.75em;font-weight:700';
                        box.textContent = '✓';
                    } else {
                        box.style.cssText =
                            'display:inline-block;width:0.85em;height:0.85em;' +
                            'border:1.5px solid #ccc;border-radius:2px;' +
                            'background:white;vertical-align:middle;margin-right:4px';
                    }
                    cb.parentNode.replaceChild(box, cb);
                });

                const data = {
                    jpeg_quality: 70,
                    image_dpi: 150,
                    convert_images_to_jpeg: 'all',
                    title: title,
                    rendering_mode: 'viewport',
                    smart_scaling_mode: 'viewport-fit',
                    viewport_width: 1300,
                    custom_css: buildExportCss(theme, isDarkMode, gptpdfShared.look(options))
                };
                // Formulas kept only as KaTeX's drawing print right with
                // KaTeX's own stylesheet and fonts (preview.js, background.js).
                if(gptpdfKatexCssCache && gptpdfNeedsKatexCss(main_clone)) {
                    data.custom_css += gptpdfKatexCssCache;
                }

                const trigger = getTriggerButton(event);
                const singlePagePrint = applyConversionOptions(
                    data,
                    trigger,
                    options
                );
                applyMarginSettings(data, options);
                // Page numbers on every page but a single long one; bookmarks
                // in the viewer's side panel whenever the table of contents is
                // on — they are the same list (background.js, render.js).
                data.page_numbers = !!options.page_numbers && !singlePagePrint;
                data.outline = !!options.toc;
                if(data.outline) gptpdfMarkOutline(main_clone, options.no_questions);

                const classes = buildCssClasses(options, singlePagePrint);
                if(isDarkMode) {
                    data.page_background_color = '212121';
                }

                // No zoom since 1.2.6: the old "Font size" (70–200 % of the
                // whole sheet) is now a text size in points (gptpdfShared.look).

                const toc = buildTocHtml(options, main_clone);
                const h1Hidden = options.title_mode === 'none' ? 'display:none;' : '';
                const displayTitle = title.length > 80
                    ? title.slice(0, 79) + '...' : title;

                // Newspaper header: meta row → heavy rule → title → light rule
                const metaRow = buildNewspaperHeader(options);
                const direction = document.documentElement.getAttribute(
                    'dir') || 'ltr';

                const body =
                    metaRow +
                    (metaRow ? '<hr style="border:none;border-top:2px solid #1a1a1a;margin:3px 0 5px">' : '') +
                    `<h1 class="main-title" style="${h1Hidden}font-size:26px;font-weight:700;margin:6px 0;line-height:1.22">` +
                    `${displayTitle}</h1>` +
                    buildRuleLHtml() +
                    toc +
                    main_clone.outerHTML;

                const htmlContent = `<!DOCTYPE html><html><head>` +
                    `<meta charSet="utf-8"/></head>` +
                    `<body class="${classes}" dir="${direction}">` +
                    `${body}</body>`;

                // Dev builds only: keep the exact page the print server gets,
                // next to the PDF, so a layout bug on a real chat can be
                // reproduced outside it (16.11: question over answer on the
                // author's chat, not on the stands).
                if(/-dev/.test(gptpdfShared.build)) {
                    // Plus the harvest's own summary (what it writes to the
                    // console: turns, top loads, climb/down seconds) — 17.11:
                    // a climb that gave up left a PDF of the last 11 pairs and
                    // no word why.
                    gptpdfDevHarvest(turnCache, filename, false);
                    gptpdfDevDump(htmlContent, data, filename, devLive, devCopy,
                        Object.assign({}, devHeader, {
                            harvest: (turnCache && turnCache.gptpdfHarvest) || null,
                            anim: typeof gptpdfAnim !== 'undefined' ? !gptpdfAnim._off() : false
                        }));
                }

                gptpdfChatGPT.doRequest(
                    htmlContent,
                    data,
                    addPdfExtension(filename),
                    cleanup
                );
            }

            if(options.title_mode === 'ask') {
                const dlgTitle = document.getElementById(
                    'gptpdf-title-overlay');
                const titleInput = document.getElementById('gptpdf-title');
                titleInput.value = title;
                gptpdfExportPause();
                dlgTitle.style.display = 'flex';
                titleInput.focus();
                document.getElementById('gptpdf-title-convert')
                    .onclick = function() {
                        dlgTitle.style.display = 'none';
                        title = titleInput.value.trim();
                        if(title) {
                            filename = title;
                        }
                        gptpdfKatexCssLoad().then(doConvert);
                    };
                const titleCancelBtns = dlgTitle.querySelectorAll(
                    '.gptpdf-close-btn');
                titleCancelBtns.forEach(btn => {
                    btn.onclick = function() {
                        dlgTitle.style.display = 'none';
                        cleanup();
                    };
                });
            } else {
                gptpdfKatexCssLoad().then(doConvert);
            }
            }); // closes lateImgPromises Promise.all
            }); // closes imgPromises Promise.all
        });
    }

    function addPdfcrowdBlock() {
        const container = document.createElement('div');
        container.innerHTML = gptpdfBlockHtml;
        container.classList.add(
            'gptpdf-block', 'gptpdf-text-right', 'gptpdf-hidden');
        document.body.appendChild(container);

        let buttons = document.querySelectorAll('.gptpdf-convert');
        buttons.forEach(element => {
            element.addEventListener('click', convert);
        });

        document.getElementById('gptpdf-cancel-loading')
            .addEventListener('click', requestHarvestCancel);

        // ── Star rating widget ────────────────────────────────────────────
        const starsEl = document.getElementById('gptpdf-stars');
        if(starsEl) {
            const stars = starsEl.querySelectorAll('.gptpdf-star');
            stars.forEach(function(s) {
                s.addEventListener('click', function() {
                    const n = parseInt(s.dataset.n);
                    const url = n >= 4
                        ? (gptpdfShared.rateUsLink || '#')
                        : (gptpdfShared.feedbackFormLink ? gptpdfShared.feedbackFormLink + '?stars=' + n : (gptpdfShared.rateUsLink || '#'));
                    window.open(url, '_blank');
                });
            });
        }

        document.getElementById('gptpdf-more').addEventListener('click', event => {
            event.stopPropagation();
            const moreButtons = document.getElementById(
                'gptpdf-extra-btns');
            if(moreButtons.classList.contains('gptpdf-hidden')) {
                moreButtons.classList.remove('gptpdf-hidden');
                // The way into Settings is page 1 of this chat (preview.js).
                if(typeof gptpdfRenderMenuSheet === 'function') gptpdfRenderMenuSheet();
            } else {
                moreButtons.classList.add('gptpdf-hidden');
            }
        });

        document.addEventListener('click', event => {
            const moreButtons = document.getElementById('gptpdf-extra-btns');

            if (!moreButtons.contains(event.target)) {
                moreButtons.classList.add('gptpdf-hidden');
            }
        });

        buttons = document.querySelectorAll('.gptpdf-close-btn');
        buttons.forEach(element => {
            element.addEventListener('click', () => {
                element.closest('.gptpdf-overlay').style.display = 'none';
            });
        });

        return container;
    }

    const gptpdf_block = addPdfcrowdBlock();

    // ── Rate Us dropdown ──────────────────────────────────────────────────
    function gptpdfShowRateUs() {
        gptpdfRateUsMode = true;
        document.getElementById('gptpdf-btn-left').style.display = 'none';
        document.getElementById('gptpdf-more').style.display = 'none';
        document.getElementById('gptpdf-rateus-face').style.display = 'flex';
    }

    function gptpdfRevertToExport() {
        gptpdfRateUsMode = false;
        gptpdfDropdownOpen = false;
        document.getElementById('gptpdf-btn-left').style.display = '';
        document.getElementById('gptpdf-more').style.display = '';
        document.getElementById('gptpdf-rateus-face').style.display = 'none';
        document.getElementById('gptpdf-rateus-dropdown').style.display = 'none';
    }

    function gptpdfOpenDropdown() {
        gptpdfDropdownOpen = true;
        document.getElementById('gptpdf-rateus-dropdown').style.display = 'flex';
    }

    function gptpdfCloseDropdown() {
        // A refusal starts the pause anew (the face may have waited here since yesterday).
        if(gptpdfRateUsMode) chrome.storage.local.set({ gptpdf_rate_at: Date.now() });
        gptpdfDropdownOpen = false;
        document.getElementById('gptpdf-rateus-dropdown').style.display = 'none';
        // revert button to Export immediately (per spec: outside click → back to Export)
        gptpdfRevertToExport();
    }

    // Hook into saveBlob — fires on every successful export
    // Rate Us appears from the 2nd successful export onward (not the 1st),
    // and only until the user has rated. Count exports in storage.
    // Pace (1.3.3): after an ask — not again that day, then every other export; after
    // three asks with no answer — once a week. It never stops for good: only a star does.
    // Also honor the legacy 'pcr_rated' key — users who rated on a pre-rename
    // build keep it in storage (survives CWS auto-update) and must NOT be re-asked.
    function gptpdfCountExport() {
        chrome.storage.local.get(['gptpdf_rated', 'gptpdf_export_count', 'pcr_rated',
            'gptpdf_rate_asks', 'gptpdf_rate_since', 'gptpdf_rate_at'], function(r) {
            if(r.gptpdf_rated || r.pcr_rated) return;
            const HOUR = 3600e3;
            const count = (r.gptpdf_export_count || 0) + 1;
            // No 'asks' on record but two exports done = asked by a build before 1.3.3.
            let asks = r.gptpdf_rate_asks !== undefined ? r.gptpdf_rate_asks : (count > 2 ? 1 : 0);
            let since = (r.gptpdf_rate_since || 0) + 1;
            let at = r.gptpdf_rate_at || 0;
            // A few hours short of a day and of a week: the next one may start earlier.
            const pause = asks < 3 ? 18 * HOUR : 7 * 24 * HOUR - 6 * HOUR;
            const due = count >= 2 && (!asks || (since >= 2 && Date.now() - at >= pause));
            if(due) { asks++; since = 0; at = Date.now(); }
            chrome.storage.local.set({ gptpdf_export_count: count, gptpdf_rate_asks: asks,
                gptpdf_rate_since: since, gptpdf_rate_at: at });
            if(due) gptpdfShowRateUs();
        });
    }
    const _gptpdfOrigSaveBlob = gptpdfChatGPT.saveBlob;
    gptpdfChatGPT.saveBlob = function(url, filename, format) {
        _gptpdfOrigSaveBlob.call(this, url, filename, format);
        gptpdfCountExport();
    };
    // The chat handed to Claude (1.2.10) is an export done too.
    const _gptpdfOrigHandOff = gptpdfChatGPT.handOff;
    gptpdfChatGPT.handOff = function(format) {
        _gptpdfOrigHandOff.call(this, format);
        gptpdfCountExport();
    };

    // Star click → open URL, mark rated, revert to Export
    document.querySelectorAll('#gptpdf-dropdown-stars .gptpdf-star').forEach(function(s) {
        s.addEventListener('click', function(e) {
            e.stopPropagation();
            const n = parseInt(s.dataset.n);
            const url = n >= 4
                ? (gptpdfShared.rateUsLink || '#')
                : (gptpdfShared.feedbackFormLink ? gptpdfShared.feedbackFormLink + '?stars=' + n : (gptpdfShared.rateUsLink || '#'));
            chrome.storage.local.set({ gptpdf_rated: true });
            gptpdfRevertToExport();
            window.open(url, '_blank');
        });
    });

    // "Not now" → same as clicking outside (hide until the next ask), but visible.
    // The ask still comes back — a dismiss is a delay, not a refusal, and the user can now see
    // that the way out exists instead of having to guess it.
    const gptpdfLater = document.getElementById('gptpdf-rateus-later');
    if(gptpdfLater) {
        gptpdfLater.addEventListener('click', function(e) {
            e.stopPropagation();
            gptpdfCloseDropdown();
        });
    }

    // Click outside → close dropdown and revert to Export
    document.addEventListener('click', function(e) {
        if(!gptpdfDropdownOpen) return;
        const btn  = document.getElementById('gptpdf-convert-main');
        const drop = document.getElementById('gptpdf-rateus-dropdown');
        if(btn && !btn.contains(e.target) && drop && !drop.contains(e.target)) {
            gptpdfCloseDropdown();
        }
    });

    // Esc → close dropdown and revert to Export
    document.addEventListener('keydown', function(e) {
        if(e.key === 'Escape' && (gptpdfRateUsMode || gptpdfDropdownOpen)) {
            gptpdfCloseDropdown();
        }
    });
    // ─────────────────────────────────────────────────────────────────────

    const BUTTON_MARGIN = -2;
    const WIDTHS = [{
        width: 135,
        cls: null
    }, {
        width: 85,
        cls: 'gptpdf-btn-smaller'
    }, {
        width: 58,
        cls: 'gptpdf-btn-smallest'
    }, {
        width: 30,
        cls: 'gptpdf-btn-xs-small'
    }];

    // Find rightmost visible content inside an element
    function findRightmostContent(container) {
        const elements = container.querySelectorAll('button, a, [role="button"], [type="button"]');
        let rightmost = null;
        let maxRight = 0;

        elements.forEach(el => {
            const rect = el.getBoundingClientRect();
            if(rect.width > 0 && rect.right > maxRight) {
                maxRight = rect.right;
                rightmost = el;
            }
        });

        return rightmost;
    }

    let prevClass = null;

    // Dev builds: what the button's placement saw in the header — the window
    // width, the gap it found, every control with its box, the header's markup.
    // "Sometimes the button drops to a second row without its word" (author,
    // 16.11, Chrome on a Mac, long-standing): the fallback place, or a cut-down
    // size, when the gap is short. A state that lasts — the button on screen
    // that way for 3 checks in a row (the check runs every second) — is noted
    // with the header as it stood, for the next export's .raw.html. A first
    // look while the page is still drawing its header is not the bug: the
    // next second puts the button right (17.11, the author's dump).
    let gptpdfDevHeaderOdd = null;
    let gptpdfDevOddRuns = 0;
    function gptpdfDevNoteOdd(reason) {
        if(!/-dev/.test(gptpdfShared.build)) return;
        if(!reason || gptpdf_block.classList.contains('gptpdf-hidden')) {
            gptpdfDevOddRuns = 0;
            return;
        }
        gptpdfDevOddRuns++;
        if(gptpdfDevOddRuns === 3) gptpdfDevHeaderOdd = gptpdfDevHeader(reason);
    }
    function gptpdfDevHeader(reason) {
        try {
            const surface = document.querySelector(
                '[data-testid="app-shell-header-context-menu-surface"]');
            const bar = surface ? (surface.closest('header') || surface)
                : document.getElementById('page-header');
            const controls = bar ? Array.from(bar.querySelectorAll('button, a, [role="button"]'))
                .map(function(el) {
                    const r = el.getBoundingClientRect();
                    return [el.tagName.toLowerCase(), el.getAttribute('data-testid') || '',
                        (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30),
                        Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.height)];
                }) : [];
            return {
                reason: reason, at: new Date().toISOString(), url: location.pathname,
                innerWidth: window.innerWidth, surface: !!surface,
                pageHeader: !!document.getElementById('page-header'),
                gap: headerGap(), blockClass: gptpdf_block.className,
                blockStyle: gptpdf_block.getAttribute('style'),
                controls: controls, html: bar ? bar.outerHTML.slice(0, 300000) : ''
            };
        } catch(e) {
            return { reason: reason, error: String(e) };
        }
    }

    // The free gap in ChatGPT's header, left of its right-hand actions:
    // { start, end, top } in viewport px, or null when no header is known.
    function headerGap() {
        // Old page: #page-header of three blocks — the gap runs from the
        // middle block's last control to the right block.
        const header = document.getElementById('page-header');
        if(header) {
            const children = header.querySelectorAll(':scope > div');
            if(children.length >= 3) {
                const leftContent = findRightmostContent(children[1]);
                // When the left container is empty, fall back to the
                // header's left edge so the right-sized button is picked.
                return {
                    start: leftContent
                        ? leftContent.getBoundingClientRect().right
                        : header.getBoundingClientRect().left,
                    end: children[2].getBoundingClientRect().left,
                    top: 10
                };
            }
        }
        // New page (10-2026, measured on the author's account 18.10): no
        // #page-header. A fixed <header>, 52 px, holds the surface
        // [data-testid="app-shell-header-context-menu-surface"] with a cluster
        // of actions on its right (upgrade nudge · × · Share · More, 8 px from
        // the top, 36 px tall). Without this the button fell back to its spare
        // place under the header's right corner (STATE 12.10). The cluster is
        // found by position, not by names: its buttons carry no test ids, and
        // the nudge comes and goes.
        const surface = document.querySelector(
            '[data-testid="app-shell-header-context-menu-surface"]');
        if(!surface) {
            return null;
        }
        const bar = surface.closest('header') || surface;
        const controls = Array.from(bar.querySelectorAll('button, a, [role="button"]'))
            .map(function(el) { return el.getBoundingClientRect(); })
            .filter(function(r) { return r.width > 0 && r.height > 0; })
            .sort(function(a, b) { return a.left - b.left; });
        if(!controls.length) {
            return null;
        }
        // From the rightmost control leftwards while the controls stand
        // close together: that run is the cluster.
        let first = controls.length - 1;
        while(first > 0 && controls[first].left - controls[first - 1].right < 24) {
            first--;
        }
        const cluster = controls.slice(first);
        const before = controls.slice(0, first);
        const top = Math.min.apply(null, cluster.map(function(r) { return r.top; }));
        const bottom = Math.max.apply(null, cluster.map(function(r) { return r.bottom; }));
        const height = gptpdf_block.offsetHeight || 36;
        return {
            start: before.length
                ? Math.max.apply(null, before.map(function(r) { return r.right; }))
                : surface.getBoundingClientRect().left,
            end: cluster[0].left - 8,     // the cluster's own spacing
            top: Math.max(0, Math.round((top + bottom - height) / 2))
        };
    }

    function changeButtonPosition() {
        const gap = headerGap();

        if(gap) {
            const gapEnd = gap.end;
            const availableSpace = gapEnd - gap.start;

            // Try each button size
            for(let j = 0; j < WIDTHS.length; j++) {
                const width = WIDTHS[j];
                if(availableSpace >= width.width + BUTTON_MARGIN * 2) {
                    const rightPos = Math.round(
                        window.innerWidth - gapEnd + BUTTON_MARGIN
                    ) + 'px';
                    const topPos = gap.top + 'px';
                    const newClass = width.cls;

                    if(rightPos !== gptpdf_block.style.right ||
                       topPos !== gptpdf_block.style.top ||
                       prevClass !== newClass) {
                        gptpdf_block.style.right = rightPos;
                        gptpdf_block.style.top = topPos;
                        prevClass = newClass;
                        gptpdf_block.classList.remove(
                            'gptpdf-btn-smaller',
                            'gptpdf-btn-smallest',
                            'gptpdf-btn-xs-small');
                        if(newClass) {
                            gptpdf_block.classList.add(newClass);
                        }
                    }
                    gptpdfDevNoteOdd(newClass ? 'narrow ' + newClass : '');
                    return;
                }
            }
        }

        // Fallback position
        gptpdfDevNoteOdd('fallback');
        gptpdf_block.style.right = '18px';
        gptpdf_block.style.top = '44px';
        gptpdf_block.classList.remove(
            'gptpdf-btn-smaller',
            'gptpdf-btn-smallest',
            'gptpdf-btn-xs-small');
        gptpdf_block.classList.add('gptpdf-btn-smaller');
        prevClass = 'gptpdf-btn-smaller';
    }

    function checkForContent() {
        const validUrl = !window.location.href.startsWith(
            'https://chatgpt.com/gpts/editor');
        const hasMessages = gptpdfHasConversation();
        const mainBtn = document.getElementById('gptpdf-convert-main');

        if(validUrl && hasMessages) {
            // ── Normal conversation: full button ──────────────────────────
            changeButtonPosition();
            gptpdf_block.classList.remove('gptpdf-hidden');

            if(mainBtn) {
                mainBtn.classList.remove('gptpdf-no-chat');
                mainBtn.disabled = false;
            }

            // fix conflict with other extensions which remove the button
            if(!gptpdf_block.isConnected) {
                console.warn('Extension conflict, another extension deleted PDFCrowd HTML, disable other extensions to fix it.\ncreating the Save as PDF button...');
                document.body.appendChild(gptpdf_block);
            }
            if(!blockStyle.isConnected) {
                console.warn('Extension conflict, another extension deleted PDFCrowd HTML, disable other extensions to fix it.\ncreating the button style...');
                document.head.appendChild(blockStyle);
            }

            // ── Welcome ripple: show rings once after install ──────────────
            function gptpdfTriggerWelcomeRipple() {
                const wrap = gptpdf_block;
                if(!wrap) return;
                const rings = [1, 2, 3].map(function() {
                    const r = document.createElement('div');
                    r.className = 'gptpdf-ring';
                    wrap.appendChild(r);
                    return r;
                });
                setTimeout(function() {
                    rings.forEach(function(r) { r.remove(); });
                }, 6000);
            }

            // New tab: flag was set in storage before tab was created, read it on load
            chrome.storage.local.get('gptpdfHighlightBtn', function(result) {
                if(!result.gptpdfHighlightBtn) return;
                chrome.storage.local.remove('gptpdfHighlightBtn');
                gptpdfTriggerWelcomeRipple();
            });

            // Existing tab: background.js sends this message instead of reloading
            chrome.runtime.onMessage.addListener(function(message) {
                if(message.action === 'gptpdfHighlightBtn') {
                    gptpdfTriggerWelcomeRipple();
                }
            });

        } else if(validUrl) {
            // ── Home page / no messages: dimmed button with tooltip ────────
            changeButtonPosition();
            gptpdf_block.classList.remove('gptpdf-hidden');

            if(mainBtn) {
                mainBtn.classList.add('gptpdf-no-chat');
                mainBtn.disabled = false; // keep clickable for the tooltip
            }

            if(!gptpdf_block.isConnected) {
                document.body.appendChild(gptpdf_block);
            }
            if(!blockStyle.isConnected) {
                document.head.appendChild(blockStyle);
            }

        } else {
            gptpdf_block.classList.add('gptpdf-hidden');
        }
    }

    // ── Tooltip click handler for home-page (no-chat) state ──────────────────
    (function() {
        const mainBtn = document.getElementById('gptpdf-convert-main');
        const tooltip = document.getElementById('gptpdf-no-chat-tooltip');
        if(!mainBtn || !tooltip) return;

        mainBtn.addEventListener('click', function(e) {
            if(!mainBtn.classList.contains('gptpdf-no-chat')) return;
            e.stopPropagation();
            tooltip.classList.add('gptpdf-tooltip-visible');
            clearTimeout(mainBtn._tooltipTimer);
            mainBtn._tooltipTimer = setTimeout(function() {
                tooltip.classList.remove('gptpdf-tooltip-visible');
            }, 3000);
        }, true); // capture so it fires before the normal convert handler
    })();

// ── Block-selection mode ──────────────────────────────────────────────────────

setupBlockMode();

const singlePageBtn = document.getElementById('gptpdf-single-page');

if (singlePageBtn) {
    gptpdfShared.getOptions(function(options) {
        if(options.single_page) {
            singlePageBtn.classList.add('gptpdf-active');
        }
    });

    singlePageBtn.addEventListener('click', function() {
        gptpdfShared.getOptions(function(options) {
            options.single_page = !options.single_page;
            chrome.storage.sync.set({options: options});
            if(options.single_page) {
                singlePageBtn.classList.add('gptpdf-active');
            } else {
                singlePageBtn.classList.remove('gptpdf-active');
            }
        });
    });
}

// The file Export makes (1.2.9): PDF, Word or Markdown, chosen in the menu,
// kept in the options, shown by the lit tile and the line under the tiles.
// The button keeps its own picture (author 17.11: «миниатюру не менять») —
// its tooltip names the file. "Select all" and "AI answers only" left the menu:
// Export takes everything anyway, and hiding questions is Settings › Questions ›
// Hidden now (the same `no_questions`).
// ⌘V on a Mac, Ctrl+V elsewhere — in the hint, the lists and the card.
function gptpdfPasteKey(text) {
    return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '') ? text : String(text).replace(/⌘V/g, 'Ctrl+V');
}

// What a split tile shows (1.3.0): the format of its group that is on, or the
// one picked there last (export_doc · export_dest), or its first.
function gptpdfGroupChoice(group, f, o) {
    const list = GPTPDF_FORMAT_GROUPS[group];
    if(list.indexOf(f) !== -1) return f;
    const kept = o && o['export_' + group];
    return list.indexOf(kept) !== -1 ? kept : list[0];
}

function gptpdfPaintFormat(f, o) {
    gptpdfFormatNow = GPTPDF_FORMATS[f] ? f : 'pdf';
    document.querySelectorAll('#gptpdf-formats .gptpdf-fmt-tile').forEach(function(t) {
        let shows = t.dataset.format;
        if(t.classList.contains('gptpdf-split')) {
            shows = gptpdfGroupChoice(t.dataset.group, gptpdfFormatNow, o || gptpdfPaintFormat.kept);
            const main = t.querySelector('.gptpdf-split-main');
            if(main.dataset.format !== shows) {
                main.dataset.format = shows;
                main.innerHTML = gptpdfFileIcon(shows, 28, 33) + '<span></span>';
                main.querySelector('span').textContent = GPTPDF_FORMATS[shows].tile;
                main.querySelector('span').classList.toggle('gptpdf-long', GPTPDF_FORMATS[shows].tile.length > 8);
            }
            main.title = gptpdfPasteKey(GPTPDF_FORMATS[shows].hint);
            t.querySelectorAll('.gptpdf-split-item').forEach(function(it) {
                it.classList.toggle('cur', it.dataset.format === shows);
                it.setAttribute('aria-checked', it.dataset.format === shows ? 'true' : 'false');
                const what = it.querySelector('.gptpdf-split-txt span');
                if(what) what.textContent = gptpdfPasteKey(GPTPDF_FORMATS[it.dataset.format].item || '');
            });
        }
        const on = shows === gptpdfFormatNow;
        t.classList.toggle('on', on);
        t.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if(o) gptpdfPaintFormat.kept = o;
    const F = GPTPDF_FORMATS[gptpdfFormatNow];
    const hint = document.getElementById('gptpdf-fmt-hint');
    if(hint) hint.textContent = gptpdfPasteKey(F.hint);
    const btn = document.getElementById('gptpdf-convert-main');
    if(btn) btn.title = F.tip || ('Export as ' + F.name + ' (' + F.ext + ')');
    // The menu's own button names the place (blockmode.js, 1.3.0).
    if(typeof gptpdfPaintGo === 'function') gptpdfPaintGo();
    if(typeof gptpdfRenderMenuSheet === 'function') gptpdfRenderMenuSheet();
}

function gptpdfSetFormat(f) {
    gptpdfShared.getOptions(function(options) {
        options.export_format = f;
        const group = GPTPDF_FORMATS[f] && GPTPDF_FORMATS[f].group;
        if(group) options['export_' + group] = f;   // the tile keeps showing it after PDF is picked
        chrome.storage.sync.set({ options: options });
        gptpdfPaintFormat(f, options);
    });
}

function gptpdfCloseSplits(except) {
    document.querySelectorAll('#gptpdf-formats .gptpdf-split.open').forEach(function(t) {
        if(t === except) return;
        t.classList.remove('open');
        const a = t.querySelector('.gptpdf-split-arrow');
        if(a) a.setAttribute('aria-expanded', 'false');
    });
}

gptpdfShared.getOptions(function(options) {
    gptpdfPaintFormat(gptpdfFormat(options), options);
});
document.querySelectorAll('#gptpdf-formats .gptpdf-fmt-tile').forEach(function(t) {
    if(!t.classList.contains('gptpdf-split')) {
        t.addEventListener('click', function() { gptpdfCloseSplits(); gptpdfSetFormat(t.dataset.format); });
        return;
    }
    const main = t.querySelector('.gptpdf-split-main');
    const arrow = t.querySelector('.gptpdf-split-arrow');
    main.addEventListener('click', function() { gptpdfCloseSplits(); gptpdfSetFormat(main.dataset.format); });
    arrow.addEventListener('click', function(e) {
        e.stopPropagation();
        const open = !t.classList.contains('open');
        gptpdfCloseSplits(t);
        t.classList.toggle('open', open);
        arrow.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    t.querySelectorAll('.gptpdf-split-item').forEach(function(it) {
        it.addEventListener('click', function(e) {
            e.stopPropagation();
            gptpdfCloseSplits();
            gptpdfSetFormat(it.dataset.format);
        });
    });
});
// A list closes on a click anywhere else, and on Escape.
document.addEventListener('click', function(e) {
    if(!e.target.closest || !e.target.closest('.gptpdf-split.open')) gptpdfCloseSplits();
});
document.addEventListener('keydown', function(e) { if(e.key === 'Escape') gptpdfCloseSplits(); });
    const options_el = document.getElementById('gptpdf-options');
    if(gptpdfShared.hasOptions) {
        options_el.addEventListener('click', function(e) {
            e.preventDefault();
            document.getElementById('gptpdf-extra-btns').classList.add('gptpdf-hidden');
            gptpdfOpenSettings();
        });
    } else {
        options_el.remove();
    }

    wireSettings();

    setInterval(checkForContent, 1000);
}

// "Only 9 of 269 messages could be read": resolves with the person's answer —
// 'retry', 'download' (the PDF of what was read) or 'close'.
function gptpdfAskPartial(p) {
    return new Promise(function(resolve) {
        const overlay = document.getElementById('gptpdf-partial-overlay');
        document.getElementById('gptpdf-partial-message').innerHTML =
            'Only <strong>' + p.read + ' of ' + p.found + '</strong> messages ' +
            'could be read.<br>ChatGPT shows messages only while they are on ' +
            'screen. Keep this tab in front and the window open while the ' +
            'export runs, then try again.';
        function answer(choice) {
            overlay.style.display = 'none';
            resolve(choice);
        }
        document.getElementById('gptpdf-partial-retry').onclick =
            function() { answer('retry'); };
        document.getElementById('gptpdf-partial-download').onclick =
            function() { answer('download'); };
        document.getElementById('gptpdf-partial-close').onclick =
            function() { answer('close'); };
        overlay.style.display = 'flex';
    });
}

gptpdfChatGPT.showError = function(status, text, hideContact) {
  gptpdfExportEnd();     // the progress card must not sit over the error
  gptpdfExportInProgress = false;   // a failure ends the export, whoever reports it
  // Every failed export funnels through here (all four paths in request.js),
  // mirroring saveBlob for success. Fire the failed-export signal with a coarse
  // reason so success rate — and the "not works" split between a too-large
  // server timeout and a blocked/offline request — is finally visible. Dev
  // builds are suppressed in background.js, so testing never counts.
  const reason = gptpdfFailureReason(status, text);
  sendGA4Event('export_failed', { reason: reason, layout: gptpdfLayoutName() });
  const html = [];
  // Gotenberg returns 503 with a raw "--api-timeout" message when rendering takes
  // too long — translate that into something a normal user can act on.
  const isTimeout = reason === 'too_large';
  if (status == 432) {
      html.push('<strong>Fair Use Notice</strong>');
      html.push('Current usage is over the limit. Please wait a while before trying again.');
  } else if (isTimeout) {
      html.push('<strong>This conversation is too large to render in time.</strong>');
      html.push('Try exporting fewer messages (Export menu › What goes in › Pick blocks…) or a shorter chat.');
  } else if (status == 'network-error') {
      html.push('Network error while connecting to the conversion service.');
      html.push('Please check your connection and try again.');
  } else {
      if (status) html.push('Something went wrong (code ' + status + ').');
      if (text) html.push(text);
      html.push('Please try again later.');
  }
  if (!hideContact && status != 432 && !isTimeout) {
      html.push('If the problem persists, contact us at ' +
          '<a href="mailto:panarin2005@gmail.com?subject=Export%20ChatGPT%20error">panarin2005@gmail.com</a>');
  }
  document.getElementById('gptpdf-error-message').innerHTML = html.join('<br>');
  document.getElementById('gptpdf-error-overlay').style.display = 'flex';
};

// Claude (1.2.10): no file — the chat copied and claude.ai opened on the
// person's click (formats.js). Counted as an export done, with its format.
gptpdfChatGPT.handOff = function(format) {
    sendGA4Event('export_completed', { layout: gptpdfLayoutName(), format: format || 'claude' });
};

gptpdfChatGPT.saveBlob = function(url, filename, format) {
    // `layout` says which ChatGPT page the export ran on (helpers.js): the new
    // one cannot be tested live from our account, so the field has to say
    // whether exports there go through. `format`: pdf, word or md (1.2.9).
    sendGA4Event('export_completed', { layout: gptpdfLayoutName(), format: format || 'pdf' });
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => {
        window.URL.revokeObjectURL(url);
    }, 100);
};

// Dev builds only (see doConvert): the HTML the print server gets, with the
// CSS background.js adds and the request parameters, saved as
// "<title>.export.html" beside the PDF. And "<title>.raw.html": ChatGPT's own
// markup, as it stood at the click and as the copy held it before our
// translation and cleanup — the export file shows only what survived them, so
// a thing lost on the way (16.11: six generated pictures; checkboxes) left no
// trace of how it was built. Both are inert <template>s: nothing loads or runs.
// Plus the header as the Export button's placement saw it, at the click and
// when the button stood cut down or under the header for 3 s (JSON).
function gptpdfDevSave(base, suffix, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type: type || 'text/html' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = base + suffix;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function() { URL.revokeObjectURL(url); }, 60000);
}

// Dev builds: the harvest's own account as a small file beside the PDF,
// "<title>.harvest.json" — its summary (messages, top loads, seconds) and the
// climb step by step with why it ended. Saved on Cancel too: a climb that
// beats its head on the top is ended by a person, and that is the run to read
// (17.11, twice on «Художник_базовый»). Small enough to keep when the big
// dumps are thrown away.
function gptpdfDevHarvest(cache, filename, cancelled) {
    try {
        gptpdfDevSave(String(filename || 'export').replace(/\.pdf$/i, ''), '.harvest.json',
            JSON.stringify({
                build: gptpdfShared.build, at: new Date().toISOString(), page: location.pathname,
                cancelled: !!cancelled,
                harvest: (cache && cache.gptpdfHarvest) || null,
                climbEnd: (cache && cache.gptpdfClimbEnd) || null,
                climbColumns: ['ms', 'atTop', 'position', 'listHeight', 'messages'],
                climb: (cache && cache.gptpdfClimbTrace) || null
            }), 'application/json');
    } catch(e) {
        console.log('[gptpdf] dev harvest record failed', e);
    }
}

function gptpdfDevDump(html, data, filename, live, copy, header) {
    const base = String(filename || 'export').replace(/\.pdf$/i, '');
    const save = function(text, suffix) { gptpdfDevSave(base, suffix, text); };
    // The markup is what this file is for: pictures keep their size in place
    // of their bytes (a chat of 40 pictures made it 170 MB, 17.11).
    const lean = function(h) {
        return (h || '').replace(/src="data:[^"]{200,}"/g, function(m) {
            return 'src="data:…(' + m.length + ' chars)"';
        });
    };
    live = lean(live);
    copy = lean(copy);
    try {
        const params = Object.assign({}, data);
        delete params.custom_css;
        params.build = gptpdfShared.build;   // which build made this file
        save(html.replace('</head>',
            '<style>' + (data.custom_css || '') + '</style>' +
            '<style>img{max-width:100% !important}</style>' +
            '<script type="application/json" id="gptpdf-dev-params">' +
            JSON.stringify(params).replace(/</g, '\\u003c') + '</script></head>'), '.export.html');
        if(live || copy) {
            save('<!doctype html><meta charset="utf-8"><title>raw</title>' +
                '<p>Build ' + gptpdfShared.build + '</p>' +
                '<h2>The page at the click</h2><template id="gptpdf-live">' + (live || '') + '</template>' +
                '<h2>The copy before translation and cleanup</h2><template id="gptpdf-copy">' +
                (copy || '') + '</template>' +
                '<script type="application/json" id="gptpdf-header">' +
                JSON.stringify(header || null).replace(/</g, '\\u003c') + '</script>', '.raw.html');
        }
    } catch(e) {
        console.log('[gptpdf] dev dump failed', e);
    }
}
