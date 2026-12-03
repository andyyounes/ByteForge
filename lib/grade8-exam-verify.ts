/**
 * Server-side re-verification of Grade 8's practical exam ("examRecipe").
 *
 * Real finding (security review, 2026-12-03): every lesson page grades a
 * student's code IN THEIR OWN BROWSER, then POSTs the result (passed, stars,
 * xpEarned) to /api/lesson-saves — which trusted it completely. Any student
 * could open DevTools, replay that POST with passed:true and no real code,
 * and the server would record a fake exam pass + notify the teacher.
 *
 * This runs the EXACT SAME check the browser runs (buildWebSrcdoc/
 * buildWebLog/examCriteria/examPolishCriteria/examStars, all ported verbatim
 * from public/lessons/grade8.html — see the comment above BROWSER_SIDE_JS)
 * inside a real headless Chromium on the server, so the student's claimed
 * result is only ever a hint — this is what actually decides passed/stars/xp
 * for a genuine exam submission.
 *
 * Deliberately scoped to just this one exam, not every challenge on the
 * site: this is the one result a teacher actually relies on. See
 * TODO-GRADE8-EXAM-VERIFY.md for the tradeoffs and what's NOT covered.
 */

// ── Ported verbatim from public/lessons/grade8.html ─────────────────────────
// Keep this block in sync if examRecipe's own requirements ever change
// there — search grade8.html for the matching function names.
const BROWSER_SIDE_JS = `
function normalizeRgb(rgbStr) {
  const m = /rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)/.exec(rgbStr || '')
  return m ? 'rgb(' + m[1] + ', ' + m[2] + ', ' + m[3] + ')' : (rgbStr || '')
}
function hasFillColor(bg) {
  if (!bg || bg === 'transparent') return false
  const m = /rgba\\(\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*([\\d.]+)\\s*\\)/.exec(bg)
  return !(m && Number(m[1]) === 0)
}
function landmark(log, tag, id) {
  return (log.landmarks || []).find(l => l.tag === tag && (id === undefined || l.id === id))
}
function buildWebLog(doc, win, html, css, js) {
  return {
    html, css, js,
    bodyText: doc.body ? doc.body.textContent : '',
    h1s: doc.querySelectorAll('h1,h2,h3').length,
    paragraphs: doc.querySelectorAll('p').length,
    buttons: doc.querySelectorAll('button').length,
    listItems: doc.querySelectorAll('li').length,
    ulItems: doc.querySelectorAll('ul li').length,
    olItems: doc.querySelectorAll('ol li').length,
    links: doc.querySelectorAll('a').length,
    bgColor: doc.body ? getComputedStyle(doc.body).backgroundColor : '',
    headingColor: doc.querySelector('h1,h2,h3') ? getComputedStyle(doc.querySelector('h1,h2,h3')).color : '',
    headingText: [...doc.querySelectorAll('h1,h2,h3')].map(e => e.textContent.trim()),
    paragraphText: [...doc.querySelectorAll('p')].map(e => e.textContent.trim()),
    h1Count: doc.querySelectorAll('h1').length,
    h2Count: doc.querySelectorAll('h2').length,
    h3Count: doc.querySelectorAll('h3').length,
    h4Count: doc.querySelectorAll('h4').length,
    h5Count: doc.querySelectorAll('h5').length,
    h2Color: doc.querySelector('h2') ? getComputedStyle(doc.querySelector('h2')).color : '',
    h3Color: doc.querySelector('h3') ? getComputedStyle(doc.querySelector('h3')).color : '',
    pColor: doc.querySelector('p') ? getComputedStyle(doc.querySelector('p')).color : '',
    linkColor: doc.querySelector('a') ? getComputedStyle(doc.querySelector('a')).color : '',
    buttonColor: doc.querySelector('button') ? getComputedStyle(doc.querySelector('button')).color : '',
    buttonBg: doc.querySelector('button') ? getComputedStyle(doc.querySelector('button')).backgroundColor : '',
    linkBg: doc.querySelector('a') ? getComputedStyle(doc.querySelector('a')).backgroundColor : '',
    linkPadTop: doc.querySelector('a') ? parseFloat(getComputedStyle(doc.querySelector('a')).paddingTop) || 0 : 0,
    linkDecoration: doc.querySelector('a') ? getComputedStyle(doc.querySelector('a')).textDecorationLine : '',
    linkHrefOk: [...doc.querySelectorAll('a')].some(a => (a.getAttribute('href') || '').trim().length > 0),
    bodyFontFamily: doc.body ? getComputedStyle(doc.body).fontFamily : '',
    h1FontSizePx: doc.querySelector('h1') ? parseFloat(getComputedStyle(doc.querySelector('h1')).fontSize) || 0 : 0,
    captionFontSizePx: doc.querySelector('.caption') ? parseFloat(getComputedStyle(doc.querySelector('.caption')).fontSize) || 0 : 0,
    boldCount: [...doc.querySelectorAll('b')].filter(e => e.textContent.trim().length > 0).length,
    italicCount: [...doc.querySelectorAll('i')].filter(e => e.textContent.trim().length > 0).length,
    underlineCount: [...doc.querySelectorAll('u')].filter(e => e.textContent.trim().length > 0).length,
    imgCount: doc.querySelectorAll('img').length,
    imgAltOk: doc.querySelectorAll('img').length > 0 && [...doc.querySelectorAll('img')].every(img => img.getAttribute('alt')?.trim()),
    pageTitle: doc.title || '',
    globals: win,
    hasArray: /\\b(?:let|const|var)\\s+\\w+\\s*=\\s*\\[/.test(js),
    hasObject: /\\b(?:let|const|var)\\s+\\w+\\s*=\\s*\\{/.test(js),
    hasVariable: /\\b(?:let|const|var)\\s+\\w+\\s*=/.test(js),
    hasPush: /\\.push\\s*\\(/.test(js),
    hasFunction: /\\bfunction\\s+\\w+\\s*\\(/.test(js),
    functionCount: (js.match(/\\bfunction\\s+\\w+\\s*\\(/g) || []).length,
    hasReturn: /\\breturn\\b/.test(js),
    hasIf: /\\bif\\s*\\(/.test(js),
    hasLSSet: /localStorage\\s*\\.\\s*setItem\\s*\\(/.test(js),
    hasLSGet: /localStorage\\s*\\.\\s*getItem\\s*\\(/.test(js),
    hasLSRemove: /localStorage\\s*\\.\\s*removeItem\\s*\\(/.test(js),
    hasJSONStringify: /JSON\\s*\\.\\s*stringify\\s*\\(/.test(js),
    hasJSONParse: /JSON\\s*\\.\\s*parse\\s*\\(/.test(js),
    hasLoop: /\\bfor\\s*\\(|\\bwhile\\s*\\(|\\.forEach\\s*\\(/.test(js),
    hasClick: /\\.addEventListener\\s*\\(\\s*['"]click['"]|\\.onclick\\s*=/.test(js),
    hasIndex: /\\[\\s*\\d+\\s*\\]/.test(js),
    hasLength: /\\.length\\b/.test(js),
    hasAnd: /&&/.test(js),
    inputCount: doc.querySelectorAll('input').length,
    numberInputCount: doc.querySelectorAll('input[type="number"]').length,
    radioInputCount: doc.querySelectorAll('input[type="radio"]').length,
    emailInputCount: doc.querySelectorAll('input[type="email"]').length,
    urlInputCount: doc.querySelectorAll('input[type="url"]').length,
    dateInputCount: doc.querySelectorAll('input[type="date"]').length,
    textareaCount: doc.querySelectorAll('textarea').length,
    requiredCount: doc.querySelectorAll('input[required], textarea[required]').length,
    labelForOk: [...doc.querySelectorAll('label[for]')].some(l => {
      const target = doc.getElementById(l.getAttribute('for'))
      return target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    }),
    checkboxCount: doc.querySelectorAll('input[type="checkbox"]').length,
    selectCount: doc.querySelectorAll('select').length,
    optionCount: doc.querySelectorAll('select option').length,
    fieldsetCount: doc.querySelectorAll('fieldset').length,
    legendCount: doc.querySelectorAll('legend').length,
    legendInsideFieldsetOk: doc.querySelectorAll('fieldset > legend, fieldset legend').length > 0,
    hasNumberConvert: /\\bNumber\\s*\\(/.test(js),
    hasToFixed: /\\.toFixed\\s*\\(/.test(js),
    hasValueRead: /\\.value\\b/.test(js),
    divs: [...doc.querySelectorAll('div')].map(d => {
      const cs = getComputedStyle(d), r = d.getBoundingClientRect()
      return {
        id: d.id || '', cls: typeof d.className === 'string' ? d.className : '',
        text: d.textContent.trim().length, nestedDivs: d.querySelectorAll('div').length,
        hasHeading: !!d.querySelector('h1,h2,h3,h4,h5,h6'), hasPara: !!d.querySelector('p'), hasLink: !!d.querySelector('a'),
        bg: cs.backgroundColor, display: cs.display,
        padTop: parseFloat(cs.paddingTop) || 0, borderW: parseFloat(cs.borderTopWidth) || 0,
        borderRadius: parseFloat(cs.borderTopLeftRadius) || 0,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
      }
    }),
    landmarks: [...doc.querySelectorAll('header,nav,main,article,section,aside,footer')].map(el => {
      const cs = getComputedStyle(el), r = el.getBoundingClientRect()
      return {
        tag: el.tagName.toLowerCase(), id: el.id || '',
        text: el.textContent.trim().length, hasLink: !!el.querySelector('a'), hasHeading: !!el.querySelector('h1,h2,h3,h4,h5,h6'),
        nested: el.querySelectorAll('header,nav,main,article,section,aside,footer').length, bg: cs.backgroundColor,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
      }
    }),
    tables: [...doc.querySelectorAll('table')].map(t => {
      const rows = [...t.querySelectorAll('tr')].map(tr => ({
        cells: [...tr.children].map(c => {
          const cs = getComputedStyle(c)
          return {
            tag: c.tagName.toLowerCase(), text: c.textContent.trim(),
            colSpan: c.colSpan || 1, rowSpan: c.rowSpan || 1,
            bg: cs.backgroundColor, borderW: parseFloat(cs.borderTopWidth) || 0, padTop: parseFloat(cs.paddingTop) || 0,
          }
        }),
      }))
      const allCells = rows.flatMap(r => r.cells)
      return {
        hasCaption: !!t.querySelector('caption') && t.querySelector('caption').textContent.trim().length > 0,
        hasThead: !!t.querySelector('thead'), hasTbody: !!t.querySelector('tbody'),
        rowCount: rows.length,
        colCount: Math.max(0, ...rows.map(r => r.cells.reduce((sum, c) => sum + c.colSpan, 0))),
        headerCellCount: rows.reduce((n, r) => n + r.cells.filter(c => c.tag === 'th').length, 0),
        hasColspan: rows.some(r => r.cells.some(c => c.colSpan > 1)),
        hasRowspan: rows.some(r => r.cells.some(c => c.rowSpan > 1)),
        borderCollapse: getComputedStyle(t).borderCollapse,
        allCellsHaveBorder: allCells.length > 0 && allCells.every(c => c.borderW >= 1),
        allCellsHavePadding: allCells.length > 0 && allCells.every(c => c.padTop >= 6),
        headerBgDiffersFromData: (() => {
          const headBg = rows.flatMap(r => r.cells).find(c => c.tag === 'th')?.bg
          const dataBg = rows.flatMap(r => r.cells).find(c => c.tag === 'td')?.bg
          return !!headBg && !!dataBg && normalizeRgb(headBg) !== normalizeRgb(dataBg)
        })(),
        rows,
      }
    }),
    media: {
      audio: [...doc.querySelectorAll('audio')].map(el => ({
        hasControls: el.hasAttribute('controls'), hasAutoplay: el.hasAttribute('autoplay'), hasLoop: el.hasAttribute('loop'), hasMuted: el.hasAttribute('muted'),
        sourceCount: el.querySelectorAll('source').length, hasDirectSrc: el.hasAttribute('src'),
        fallbackText: el.textContent.trim().length,
      })),
      video: [...doc.querySelectorAll('video')].map(el => ({
        hasControls: el.hasAttribute('controls'), hasAutoplay: el.hasAttribute('autoplay'), hasLoop: el.hasAttribute('loop'), hasMuted: el.hasAttribute('muted'),
        sourceCount: el.querySelectorAll('source').length, hasDirectSrc: el.hasAttribute('src'),
        fallbackText: el.textContent.trim().length, hasPoster: el.hasAttribute('poster'),
        width: el.width || 0, height: el.height || 0,
      })),
    },
    meta: {
      hasCharset: !!doc.querySelector('meta[charset]'),
      hasViewport: !!doc.querySelector('meta[name="viewport"]'),
      description: doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || '',
      keywords: doc.querySelector('meta[name="keywords"]')?.getAttribute('content')?.trim() || '',
      og: Object.fromEntries(['title', 'description', 'image'].map(p =>
        [p, doc.querySelector('meta[property="og:' + p + '"]')?.getAttribute('content')?.trim() || ''])),
    },
    responsive: (() => {
      const frame = win.frameElement
      const empty = { wide: [], narrow: [] }
      if (!frame) return empty
      const origWidth = frame.style.width
      const measure = () => [...doc.querySelectorAll('[id],[class]')].map(el => {
        const cs = getComputedStyle(el)
        return {
          id: el.id || '', cls: typeof el.className === 'string' ? el.className : '',
          display: cs.display, flexDirection: cs.flexDirection,
          fontSize: parseFloat(cs.fontSize) || 0, width: el.getBoundingClientRect().width,
        }
      })
      frame.style.width = '900px'
      const wide = measure()
      frame.style.width = '320px'
      const narrow = measure()
      frame.style.width = origWidth || '480px'
      return { wide, narrow }
    })(),
  }
}
function examCriteria(log) {
  return [
    { label: 'div', ok: (log.divs || []).length >= 1 },
    { label: 'ol', ok: log.olItems >= 1 },
    { label: 'ul', ok: log.ulItems >= 1 },
    { label: 'link', ok: !!log.linkHrefOk },
    { label: 'img', ok: log.imgCount >= 1 },
  ]
}
function examPolishCriteria(log) {
  const h = landmark(log, 'header')
  return [
    { label: 'header-bg', ok: !!(h && hasFillColor(h.bg)) },
    { label: 'all-headings', ok: log.h1Count >= 1 && log.h2Count >= 1 && log.h3Count >= 1 && log.h4Count >= 1 },
    { label: 'div-bg', ok: (log.divs || []).some(d => hasFillColor(d.bg)) },
    { label: 'link-button', ok: hasFillColor(log.linkBg) && log.linkPadTop >= 6 },
  ]
}
function examStars(log) {
  if (!examCriteria(log).every(c => c.ok)) return 0
  const polishDone = examPolishCriteria(log).filter(c => c.ok).length
  const polishTotal = examPolishCriteria(log).length
  if (polishDone >= polishTotal) return 3
  if (polishDone >= Math.ceil(polishTotal / 2)) return 2
  return 1
}
function examXpForStars(stars) {
  return { 0: 0, 1: 40, 2: 80, 3: 100 }[stars] ?? 0
}
`

// Ported verbatim from buildWebSrcdoc() in grade8.html — same wrapping
// (window.onerror in its own script block, the student's code in a
// try/catch) so a syntax/runtime error in the student's JS behaves exactly
// the same way here as it did in their own browser.
function buildWebSrcdoc(html: string, css: string, js: string): string {
  const openTag = '<' + 'script>'
  const closeTag = '<' + '/script>'
  return `<!DOCTYPE html><html><head><style>${css}</style></head><body>${html}`
    + `${openTag}window.onerror = function(msg){ try { parent.postMessage({__bfWebError: String(msg)}, '*') } catch(e){} };${closeTag}\n`
    + `${openTag}`
    + `try {\n${js}\n} catch(e) { try { parent.postMessage({__bfWebError: String(e.message)}, '*') } catch(e2){} }\n${closeTag}</body></html>`
}

export interface ExamVerifyResult {
  passed: boolean
  stars: number
  xpEarned: number
  criteria: { label: string; ok: boolean }[]
  polish: { label: string; ok: boolean }[]
  error?: string
}

const SERVERLESS = !!process.env.VERCEL || !!process.env.AWS_LAMBDA_FUNCTION_VERSION

/**
 * Independently re-runs examRecipe's grading against the submitted code in a
 * real headless browser. Never trust the client's own passed/stars/xpEarned
 * for this exam — call this and use ITS result instead.
 */
export async function verifyExamRecipe(html: string, css: string, js: string): Promise<ExamVerifyResult> {
  const { chromium } = await import('playwright-core')

  let launchOptions: Parameters<typeof chromium.launch>[0] = { headless: true }
  if (SERVERLESS) {
    // @sparticuz/chromium ships a Chromium binary built for AWS Lambda/
    // Vercel's serverless runtime — the locally-installed Playwright browser
    // (used below in dev) won't run there at all.
    const sparticuzChromium = (await import('@sparticuz/chromium')).default
    launchOptions = {
      headless: true,
      args: sparticuzChromium.args,
      executablePath: await sparticuzChromium.executablePath(),
    }
  }

  const browser = await chromium.launch(launchOptions)
  try {
    const page = await browser.newPage()
    const srcdoc = buildWebSrcdoc(html ?? '', css ?? '', js ?? '')
    await page.setContent(srcdoc, { waitUntil: 'load' })
    // Same settle delay buildWebLog's own caller (loadWebPage) gives the
    // student's code in the real browser, for anything timing-sensitive
    // (DOMContentLoaded handlers, etc.).
    await page.waitForTimeout(80)

    const result = await page.evaluate(
      ({ browserSideJs, html, css, js }) => {
        // eslint-disable-next-line no-eval
        ;(0, eval)(browserSideJs)
        // @ts-expect-error — defined by the eval'd BROWSER_SIDE_JS above
        const log = buildWebLog(document, window, html, css, js)
        // @ts-expect-error
        const criteria = examCriteria(log)
        // @ts-expect-error
        const polish = examPolishCriteria(log)
        // @ts-expect-error
        const stars = examStars(log)
        // @ts-expect-error
        const xpEarned = examXpForStars(stars)
        return { passed: criteria.every((c: { ok: boolean }) => c.ok), stars, xpEarned, criteria, polish }
      },
      { browserSideJs: BROWSER_SIDE_JS, html: html ?? '', css: css ?? '', js: js ?? '' }
    )
    return result
  } catch (e: unknown) {
    return {
      passed: false, stars: 0, xpEarned: 0, criteria: [], polish: [],
      error: e instanceof Error ? e.message : 'Exam verification failed',
    }
  } finally {
    await browser.close()
  }
}
