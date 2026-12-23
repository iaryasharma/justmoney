package app.justmoney;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RupeeSignTest {
    private static final String[] RUPEE = {"########", "...##...", "....##..", "########", "....##..", "...##...", "###.....", ".##.....", "..##....", "...##..."};
    private static final String[] SEVEN = {"########", "......##", ".....##.", ".....##.", "....##..", "....##..", "...##...", "...##...", "..##....", "..##...."};
    private static final String[] TWO = {".######.", "##....##", "......##", "......##", ".....##.", "....##..", "...##...", "..##....", ".##.....", "########"};

    /** The glyph, then a gap and a "1", drawn three times as big on a plain background. */
    private static boolean leads(String[] glyph, int fg, int bg) {
        int s = 3, w = 16 * s, h = 12 * s;
        int[] lum = new int[w * h];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            int gy = y / s - 1, gx = x / s - 1;
            boolean ink = gy >= 0 && gy < 10 && (gx >= 0 && gx < 8 ? glyph[gy].charAt(gx) == '#' : gx == 10);
            lum[y * w + x] = ink ? fg : bg;
        }
        return RupeeSign.leads(lum, w, h);
    }

    @Test public void tellsRupeeFromSevenAndTwo() {
        for (int[] c : new int[][] {{20, 250}, {240, 10}}) { // light and dark screens
            assertTrue(leads(RUPEE, c[0], c[1]));
            assertFalse(leads(SEVEN, c[0], c[1]));
            assertFalse(leads(TWO, c[0], c[1]));
        }
    }

    @Test public void emptyPicturesAreNotRupees() {
        assertFalse(RupeeSign.leads(new int[100], 10, 10));
        assertFalse(RupeeSign.leads(new int[0], 0, 0));
    }
}
