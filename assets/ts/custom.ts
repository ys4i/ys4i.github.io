/**
 * Minimal, dependency-free ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level M).
 * Renders the current page's canonical URL into #menu-qr-code.
 */

interface VersionSpec {
    version: number;
    totalDataCodewords: number;
    ecCodewordsPerBlock: number;
    group1Blocks: number;
    group1DataCodewords: number;
    group2Blocks: number;
    group2DataCodewords: number;
    alignmentCoords: number[];
}

// Versions 1..10 specification for Error Correction Level M (format ECC bits = 0b00)
const VERSION_SPECS_M: VersionSpec[] = [
    { version: 1, totalDataCodewords: 16, ecCodewordsPerBlock: 10, group1Blocks: 1, group1DataCodewords: 16, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [] },
    { version: 2, totalDataCodewords: 28, ecCodewordsPerBlock: 16, group1Blocks: 1, group1DataCodewords: 28, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 18] },
    { version: 3, totalDataCodewords: 44, ecCodewordsPerBlock: 26, group1Blocks: 1, group1DataCodewords: 44, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 22] },
    { version: 4, totalDataCodewords: 64, ecCodewordsPerBlock: 18, group1Blocks: 2, group1DataCodewords: 32, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 26] },
    { version: 5, totalDataCodewords: 86, ecCodewordsPerBlock: 24, group1Blocks: 2, group1DataCodewords: 43, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 30] },
    { version: 6, totalDataCodewords: 108, ecCodewordsPerBlock: 16, group1Blocks: 4, group1DataCodewords: 27, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 34] },
    { version: 7, totalDataCodewords: 124, ecCodewordsPerBlock: 18, group1Blocks: 4, group1DataCodewords: 31, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 22, 38] },
    { version: 8, totalDataCodewords: 154, ecCodewordsPerBlock: 22, group1Blocks: 2, group1DataCodewords: 38, group2Blocks: 2, group2DataCodewords: 39, alignmentCoords: [6, 24, 42] },
    { version: 9, totalDataCodewords: 182, ecCodewordsPerBlock: 22, group1Blocks: 3, group1DataCodewords: 36, group2Blocks: 2, group2DataCodewords: 37, alignmentCoords: [6, 26, 46] },
    { version: 10, totalDataCodewords: 216, ecCodewordsPerBlock: 26, group1Blocks: 4, group1DataCodewords: 43, group2Blocks: 1, group2DataCodewords: 44, alignmentCoords: [6, 28, 50] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) {
            x ^= 0x11d;
        }
    }
    for (let i = 255; i < 512; i++) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
})();

function gfMul(a: number, b: number): number {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
        const next = new Uint8Array(poly.length + 1);
        const root = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], root);
        }
        poly = next;
    }
    return poly;
}

function rsComputeParity(data: Uint8Array, ecLen: number): Uint8Array {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
        const factor = data[i] ^ rem[0];
        rem.copyWithin(0, 1);
        rem[ecLen - 1] = 0;
        if (factor !== 0) {
            for (let j = 0; j < ecLen; j++) {
                rem[j] ^= gfMul(gen[j + 1], factor);
            }
        }
    }
    return rem;
}

function selectVersion(byteLength: number): VersionSpec {
    for (const spec of VERSION_SPECS_M) {
        const countBits = spec.version <= 9 ? 8 : 16;
        const maxBytes = Math.floor((spec.totalDataCodewords * 8 - 4 - countBits) / 8);
        if (byteLength <= maxBytes) {
            return spec;
        }
    }
    throw new Error("URL is too long for QR version 1..10");
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
    const bits: number[] = [];
    const pushBits = (val: number, len: number) => {
        for (let i = len - 1; i >= 0; i--) {
            bits.push((val >>> i) & 1);
        }
    };

    // Byte mode indicator (0100)
    pushBits(0b0100, 4);
    // Character count indicator
    const countBits = spec.version <= 9 ? 8 : 16;
    pushBits(bytes.length, countBits);

    for (let i = 0; i < bytes.length; i++) {
        pushBits(bytes[i], 8);
    }

    const capacityBits = spec.totalDataCodewords * 8;
    const terminatorLen = Math.min(4, capacityBits - bits.length);
    pushBits(0, terminatorLen);

    while (bits.length % 8 !== 0) {
        bits.push(0);
    }

    const dataCodewords = new Uint8Array(spec.totalDataCodewords);
    const filledBytes = bits.length / 8;
    for (let i = 0; i < filledBytes; i++) {
        let b = 0;
        for (let j = 0; j < 8; j++) {
            b = (b << 1) | bits[i * 8 + j];
        }
        dataCodewords[i] = b;
    }

    const padBytes = [0xec, 0x11];
    for (let i = filledBytes; i < spec.totalDataCodewords; i++) {
        dataCodewords[i] = padBytes[(i - filledBytes) % 2];
    }

    const dataBlocks: Uint8Array[] = [];
    const ecBlocks: Uint8Array[] = [];
    let offset = 0;

    for (let i = 0; i < spec.group1Blocks; i++) {
        const block = dataCodewords.slice(offset, offset + spec.group1DataCodewords);
        offset += spec.group1DataCodewords;
        dataBlocks.push(block);
        ecBlocks.push(rsComputeParity(block, spec.ecCodewordsPerBlock));
    }

    for (let i = 0; i < spec.group2Blocks; i++) {
        const block = dataCodewords.slice(offset, offset + spec.group2DataCodewords);
        offset += spec.group2DataCodewords;
        dataBlocks.push(block);
        ecBlocks.push(rsComputeParity(block, spec.ecCodewordsPerBlock));
    }

    const totalBlocks = dataBlocks.length;
    const totalCodewords = spec.totalDataCodewords + totalBlocks * spec.ecCodewordsPerBlock;
    const result = new Uint8Array(totalCodewords);
    let outIdx = 0;

    const maxDataBlockLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
    for (let i = 0; i < maxDataBlockLen; i++) {
        for (let b = 0; b < totalBlocks; b++) {
            if (i < dataBlocks[b].length) {
                result[outIdx++] = dataBlocks[b][i];
            }
        }
    }

    for (let i = 0; i < spec.ecCodewordsPerBlock; i++) {
        for (let b = 0; b < totalBlocks; b++) {
            result[outIdx++] = ecBlocks[b][i];
        }
    }

    return result;
}

function computeFormatBits(mask: number): number {
    // ECC Level M = 00
    const data = (0b00 << 3) | mask;
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
        if ((rem >>> i) & 1) {
            rem ^= 0x537 << (i - 10);
        }
    }
    return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
        if ((rem >>> i) & 1) {
            rem ^= 0x1f25 << (i - 12);
        }
    }
    return (version << 12) | rem;
}

function applyFormatBits(modules: boolean[][], isFunction: boolean[][], size: number, mask: number, markFunction = false) {
    const bits = computeFormatBits(mask);
    const setModule = (r: number, c: number, dark: boolean) => {
        modules[r][c] = dark;
        if (markFunction) isFunction[r][c] = true;
    };

    // Around top-left finder
    for (let i = 0; i <= 5; i++) setModule(i, 8, ((bits >>> i) & 1) !== 0);
    setModule(7, 8, ((bits >>> 6) & 1) !== 0);
    setModule(8, 8, ((bits >>> 7) & 1) !== 0);
    setModule(8, 7, ((bits >>> 8) & 1) !== 0);
    for (let i = 9; i < 15; i++) setModule(8, 14 - i, ((bits >>> i) & 1) !== 0);

    // Top-right and bottom-left
    for (let i = 0; i < 8; i++) setModule(8, size - 1 - i, ((bits >>> i) & 1) !== 0);
    for (let i = 8; i < 15; i++) setModule(size - 15 + i, 8, ((bits >>> i) & 1) !== 0);
    setModule(size - 8, 8, true); // Fixed dark module
}

function maskBit(mask: number, r: number, c: number): boolean {
    switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
        case 7: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
        default: return false;
    }
}

function computePenalty(modules: boolean[][], size: number): number {
    let penalty = 0;

    // N1: 5+ consecutive modules of same color in row/col
    for (let r = 0; r < size; r++) {
        let runColor = modules[r][0];
        let runLen = 1;
        for (let c = 1; c < size; c++) {
            if (modules[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    for (let c = 0; c < size; c++) {
        let runColor = modules[0][c];
        let runLen = 1;
        for (let r = 1; r < size; r++) {
            if (modules[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // N2: 2x2 blocks of same color
    for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
            const color = modules[r][c];
            if (
                modules[r][c + 1] === color &&
                modules[r + 1][c] === color &&
                modules[r + 1][c + 1] === color
            ) {
                penalty += 3;
            }
        }
    }

    // N3: 1:1:3:1:1 finder-like patterns surrounded by 4 light modules
    const isLight = (r: number, c: number) => (r < 0 || r >= size || c < 0 || c >= size ? true : !modules[r][c]);
    for (let r = 0; r < size; r++) {
        for (let c = 0; c <= size - 7; c++) {
            if (
                modules[r][c] &&
                !modules[r][c + 1] &&
                modules[r][c + 2] &&
                modules[r][c + 3] &&
                modules[r][c + 4] &&
                !modules[r][c + 5] &&
                modules[r][c + 6]
            ) {
                const leftWhite = isLight(r, c - 1) && isLight(r, c - 2) && isLight(r, c - 3) && isLight(r, c - 4);
                const rightWhite = isLight(r, c + 7) && isLight(r, c + 8) && isLight(r, c + 9) && isLight(r, c + 10);
                if (leftWhite || rightWhite) penalty += 40;
            }
        }
    }
    for (let c = 0; c < size; c++) {
        for (let r = 0; r <= size - 7; r++) {
            if (
                modules[r][c] &&
                !modules[r + 1][c] &&
                modules[r + 2][c] &&
                modules[r + 3][c] &&
                modules[r + 4][c] &&
                !modules[r + 5][c] &&
                modules[r + 6][c]
            ) {
                const topWhite = isLight(r - 1, c) && isLight(r - 2, c) && isLight(r - 3, c) && isLight(r - 4, c);
                const bottomWhite = isLight(r + 7, c) && isLight(r + 8, c) && isLight(r + 9, c) && isLight(r + 10, c);
                if (topWhite || bottomWhite) penalty += 40;
            }
        }
    }

    // N4: balance of dark modules
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (modules[r][c]) darkCount++;
        }
    }
    const total = size * size;
    const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
    penalty += k * 10;

    return penalty;
}

function generateQrMatrix(text: string): boolean[][] {
    const bytes = new TextEncoder().encode(text);
    const spec = selectVersion(bytes.length);
    const size = 17 + spec.version * 4;

    const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
    const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

    const setFunctionModule = (r: number, c: number, dark: boolean) => {
        if (r < 0 || r >= size || c < 0 || c >= size) return;
        modules[r][c] = dark;
        isFunction[r][c] = true;
    };

    // Finder patterns + separators
    const drawFinder = (top: number, left: number) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                setFunctionModule(top + dr, left + dc, inOuter && (onBorder || inInner));
            }
        }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const coords = spec.alignmentCoords;
    for (let i = 0; i < coords.length; i++) {
        for (let j = 0; j < coords.length; j++) {
            if ((i === 0 && j === 0) || (i === 0 && j === coords.length - 1) || (i === coords.length - 1 && j === 0)) {
                continue;
            }
            const cr = coords[i];
            const cc = coords[j];
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const dist = Math.max(Math.abs(dr), Math.abs(dc));
                    setFunctionModule(cr + dr, cc + dc, dist !== 1);
                }
            }
        }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
        const dark = i % 2 === 0;
        if (!isFunction[6][i]) setFunctionModule(6, i, dark);
        if (!isFunction[i][6]) setFunctionModule(i, 6, dark);
    }

    // Reserve format info & dark module
    applyFormatBits(modules, isFunction, size, 0, true);

    // Version info (version >= 7)
    if (spec.version >= 7) {
        const vBits = computeVersionBits(spec.version);
        for (let i = 0; i < 18; i++) {
            const dark = ((vBits >>> i) & 1) !== 0;
            const a = Math.floor(i / 3);
            const b = size - 11 + (i % 3);
            setFunctionModule(a, b, dark);
            setFunctionModule(b, a, dark);
        }
    }

    // Place data & EC bits
    const codewords = buildCodewords(bytes, spec);
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
            const r = upward ? size - 1 - vert : vert;
            for (let j = 0; j < 2; j++) {
                const c = right - j;
                if (!isFunction[r][c]) {
                    let dark = false;
                    if (bitIdx < totalBits) {
                        const byteVal = codewords[bitIdx >>> 3];
                        dark = ((byteVal >>> (7 - (bitIdx & 7))) & 1) !== 0;
                        bitIdx++;
                    }
                    modules[r][c] = dark;
                }
            }
        }
        upward = !upward;
    }

    // Choose best mask (0..7)
    let bestMask = 0;
    let bestPenalty = Infinity;

    for (let mask = 0; mask < 8; mask++) {
        const candidate = modules.map((row, r) =>
            row.map((val, c) => (!isFunction[r][c] && maskBit(mask, r, c) ? !val : val))
        );
        applyFormatBits(candidate, isFunction, size, mask, false);
        const penalty = computePenalty(candidate, size);
        if (penalty < bestPenalty) {
            bestPenalty = penalty;
            bestMask = mask;
        }
    }

    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (!isFunction[r][c] && maskBit(bestMask, r, c)) {
                modules[r][c] = !modules[r][c];
            }
        }
    }
    applyFormatBits(modules, isFunction, size, bestMask, false);

    return modules;
}

function renderQrSvg(url: string): SVGSVGElement {
    const matrix = generateQrMatrix(url);
    const size = matrix.length;
    const margin = 2;
    const viewSize = size + margin * 2;
    const ns = "http://www.w3.org/2000/svg";

    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${viewSize} ${viewSize}`);
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("aria-hidden", "true");

    let d = "";
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (matrix[r][c]) {
                d += `M${c + margin} ${r + margin}h1v1h-1z`;
            }
        }
    }

    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "#000000");
    svg.appendChild(path);

    return svg;
}

function initMenuQrCode() {
    const container = document.getElementById("menu-qr-code");
    if (!container) return;

    const box = container.querySelector(".menu-qr-box");
    if (!box || box.children.length > 0) return;

    const targetUrl =
        container.getAttribute("data-qr-url") ||
        new URL(window.location.pathname, "https://ys4i.github.io/").href;

    try {
        const svg = renderQrSvg(targetUrl);
        box.appendChild(svg);
    } catch (err) {
        console.error("Failed to generate QR code:", err);
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initMenuQrCode);
} else {
    initMenuQrCode();
}

