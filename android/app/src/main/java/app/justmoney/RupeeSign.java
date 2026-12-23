package app.justmoney;

/** The text reader has no "₹" and reads it as a leading 7 or 2 ("₹206" → "7206"). The picture settles it: "₹" has two bars across its top half, 7 and 2 have one. */
final class RupeeSign {
    private RupeeSign() {}

    /** @param lum brightness (0-255), row by row, of a picture of one line of text */
    static boolean leads(int[] lum, int w, int h) {
        if (w <= 0 || h <= 0 || lum.length < w * h) return false;
        int[] count = new int[256];
        int min = 255, max = 0;
        for (int i = 0; i < w * h; i++) { count[lum[i]]++; min = Math.min(min, lum[i]); max = Math.max(max, lum[i]); }
        int bg = 0;
        for (int seen = count[0]; seen <= w * h / 2; seen += count[++bg]) { /* the middle brightness is the background */ }
        int far = Math.max(bg - min, max - bg);
        if (far < 60) return false;
        boolean[] ink = new boolean[w * h];
        for (int i = 0; i < ink.length; i++) ink[i] = Math.abs(lum[i] - bg) > far / 2;
        // the first character: from the first inked column to the next empty one
        int x0 = 0;
        while (x0 < w && !inked(ink, w, h, x0)) x0++;
        int x1 = x0;
        while (x1 < w && inked(ink, w, h, x1)) x1++;
        int y0 = h, y1 = 0;
        for (int y = 0; y < h; y++) for (int x = x0; x < x1; x++) if (ink[y * w + x]) { y0 = Math.min(y0, y); y1 = y + 1; }
        int gw = x1 - x0, gh = y1 - y0;
        if (gw < 6 || gh < 10 || gw > gh * 1.1) return false;
        int bars = 0;
        boolean on = false;
        for (int y = y0; y < y0 + gh * 55 / 100; y++) {
            int best = 0, run = 0;
            for (int x = x0; x < x1; x++) { run = ink[y * w + x] ? run + 1 : 0; best = Math.max(best, run); }
            if (!on && best >= gw * 0.75) { bars++; on = true; } else if (on && best < gw * 0.6) on = false;
        }
        return bars >= 2;
    }

    private static boolean inked(boolean[] ink, int w, int h, int x) {
        for (int y = 0; y < h; y++) if (ink[y * w + x]) return true;
        return false;
    }
}
