/**
 * Scrollbars in a design. A screenshot taken in a browser window on Windows or Linux shows them (on macOS when they are set to always show), and the page is
 * laid out beside them. The page's own screenshot is taken without, so everything would seem 15px too wide.
 */
/** Narrowest and widest bar browsers draw, in CSS px. */
const BAR_WIDTHS = [10, 20];
/** Shortest handle, and how far its grey is from the track's. */
const MIN_HANDLE = 17;
const MIN_CONTRAST = 24;
/** Handle and track of the bars Chromium draws in a page that styles none: [track, handle, handle's width, room on each side]. */
const KNOWN = [
    [0xfc, 0x8b, 9, 3],
    [0xf1, 0xc1, 13, 1],
    [0xfa, 0xc1, 8, 2],
];
const grey = (img, x, y) => {
    const i = (y * img.width + x) * 4;
    const [r, g, b] = [img.data[i], img.data[i + 1], img.data[i + 2]];
    return Math.max(r, g, b) - Math.min(r, g, b) <= 6 ? g : undefined;
};
/**
 * The bar of macOS: 15px, with a line of its own at each side and a round handle of 8px a little right of the middle.
 */
function macScrollbar(img) {
    const { width: w, height: h } = img;
    const slack = img.lossy ? 12 : 2;
    const is = (x, y, level) => Math.abs((grey(img, x, y) ?? -99) - level) <= slack;
    let [first, last, held] = [-1, -1, 0];
    for (let y = 0; y < h; y++) {
        if (!is(w - 15, y, 0xe8) || !is(w - 1, y, 0xed) || ![w - 13, w - 3, w - 2].every((x) => is(x, y, 0xfa)))
            return undefined;
        // The handle is grey, and darker under the pointer.
        const level = grey(img, w - 8, y);
        if (level === undefined)
            return undefined;
        if (level > 0xfa - MIN_CONTRAST)
            continue;
        if (first < 0)
            first = y;
        last = y;
        held++;
    }
    // One handle, not a pattern of several.
    return held >= MIN_HANDLE && held < h - 2 && last - first + 1 === held ? 15 : undefined;
}
/**
 * Width of the page's own scrollbar at the right edge, or undefined. It is a grey strip as high as the picture with
 * nothing on it but one handle in the middle of its width and, in some browsers, a small arrow at each end.
 */
export function pageScrollbar(img) {
    const { width: w, height: h } = img;
    if (w < 200 || h < 100)
        return undefined;
    const mac = macScrollbar(img);
    if (mac)
        return mac;
    const track = grey(img, w - 1, h >> 1);
    if (track === undefined)
        return undefined;
    // A JPEG or WebP shifts the greys a little, most of all next to the handle and to the page.
    const slack = img.lossy ? 12 : 2;
    const isTrack = (x, y) => Math.abs((grey(img, x, y) ?? -99) - track) <= slack;
    for (let y = 0; y < h; y++)
        if (!isTrack(w - 1, y))
            return undefined;
    // The handle: the longest stretch of one other grey in the column that crosses it.
    let handle;
    for (const x of [w - 5, w - 7, w - 9]) {
        for (let y = 0; y < h;) {
            const level = grey(img, x, y);
            if (level === undefined)
                return undefined;
            let end = y + 1;
            while (end < h && Math.abs((grey(img, x, end) ?? -99) - level) <= slack)
                end++;
            if (Math.abs(level - track) >= MIN_CONTRAST && end - y >= MIN_HANDLE && (!handle || end - y > handle.y1 - handle.y0))
                handle = { x, y0: y, y1: end, level };
            y = end;
        }
        if (handle)
            break;
    }
    if (!handle || handle.y1 - handle.y0 >= h - 2)
        return undefined;
    const mid = (handle.y0 + handle.y1) >> 1;
    const on = (x) => Math.abs((grey(img, x, mid) ?? -99) - handle.level) <= slack;
    let [x0, x1] = [handle.x, handle.x];
    while (x0 > w - 24 && on(x0 - 1))
        x0--;
    while (x1 < w - 1 && on(x1 + 1))
        x1++;
    const seen = 2 * w - (x0 + x1 + 1);
    // The edges of the handle are blurred in a lossy picture, so only the two widths Chromium draws are told apart.
    const bar = !img.lossy ? seen : seen >= 14 && seen <= 15 ? 15 : seen >= 17 && seen <= 18 ? 17 : 0;
    if (bar < BAR_WIDTHS[0] || bar > BAR_WIDTHS[1] || w - bar >= x0)
        return undefined;
    // Beside the handle there is nothing at all, over the whole height but for the arrows at the ends.
    const arrows = bar + 3;
    for (let y = 0; y < h; y++) {
        if (!img.lossy && !isTrack(w - bar, y))
            return undefined;
        const room = img.lossy ? 16 : 6;
        if (y < arrows || y >= h - arrows || (y >= handle.y0 - room && y < handle.y1 + room))
            continue;
        for (let x = w - bar + (img.lossy ? 3 : 0); x < w; x++)
            if (!isTrack(x, y))
                return undefined;
    }
    return bar;
}
/** Where the design shows the scrollbar of a panel, by the exact greys of an unstyled one. */
export function panelScrollbar(img) {
    const { width: w, height: h } = img;
    for (const [track, handle, wide, room] of KNOWN) {
        const is = (x, y, level) => {
            const i = (y * w + x) * 4;
            return img.data[i] === level && img.data[i + 1] === level && img.data[i + 2] === level;
        };
        const across = (x, y) => {
            for (let k = 0; k < wide; k++)
                if (!is(x + k, y, handle))
                    return false;
            for (let k = 1; k <= room; k++)
                if (!is(x - k, y, track) || !is(x + wide - 1 + k, y, track))
                    return false;
            return true;
        };
        for (let y = MIN_HANDLE; y < h - 1; y += MIN_HANDLE) {
            for (let x = room; x < w - wide - room; x++) {
                if (!is(x, y, handle) || !across(x, y))
                    continue;
                let run = 1;
                while (y - run >= 0 && across(x, y - run))
                    run++;
                let down = 1;
                while (y + down < h && across(x, y + down))
                    down++;
                if (run + down - 1 >= MIN_HANDLE)
                    return { x: x - room, y: y - run + 1 };
            }
        }
    }
    return undefined;
}
/** The picture without the `cut` columns at its right edge. */
export function withoutRight(img, cut) {
    const width = img.width - cut;
    const data = Buffer.alloc(width * img.height * 4);
    for (let y = 0; y < img.height; y++)
        img.data.copy(data, y * width * 4, y * img.width * 4, (y * img.width + width) * 4);
    return { ...img, data, width };
}
