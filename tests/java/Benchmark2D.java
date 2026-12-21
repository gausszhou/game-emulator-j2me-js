import javax.microedition.midlet.*;
import javax.microedition.lcdui.*;

/**
 * benchmark_2d: 2D 软件绘制性能测试。
 *
 * 每帧在 240x320 画布上绘制数百个矩形、线段与三角形，并显示实时 FPS。
 * 按 FIRE / 5 重置统计。
 */
public class Benchmark2D extends MIDlet {
    private BenchCanvas canvas;

    protected void startApp() {
        if (canvas == null) canvas = new BenchCanvas();
        Display.getDisplay(this).setCurrent(canvas);
    }
    protected void pauseApp() {}
    protected void destroyApp(boolean unconditional) {}

    static final class BenchCanvas extends Canvas {
        private static final int RECTS = 420;
        private static final int LINES = 90;
        private static final int TRIS = 16;

        private long frameNo;
        private long frames;
        private long lastReport;
        private int fps;

        BenchCanvas() {
            setFullScreenMode(true);
        }

        protected void paint(Graphics g) {
            long now = System.currentTimeMillis();
            if (lastReport == 0) lastReport = now;
            frames++;
            long elapsed = now - lastReport;
            if (elapsed >= 500) {
                fps = (int) (frames * 1000 / elapsed);
                frames = 0;
                lastReport = now;
            }
            frameNo++;

            int w = getWidth();
            int h = getHeight();
            g.setColor(0x0c1020);
            g.fillRect(0, 0, w, h);

            int seed = (int) frameNo;
            for (int i = 0; i < RECTS; i++) {
                int x = (int) ((seed * 7 + i * 53) % w);
                int y = (int) ((seed * 11 + i * 37) % h);
                int size = 6 + (i % 14);
                int r = (i * 29 + seed) & 0xff;
                int gr = (i * 47 + seed * 2) & 0xff;
                int b = (i * 83 + seed * 3) & 0xff;
                g.setColor((r << 16) | (gr << 8) | b);
                g.fillRect(x, y, size, size);
            }

            for (int i = 0; i < LINES; i++) {
                int x1 = (int) ((i * 31 + seed * 5) % w);
                int y1 = (int) ((i * 19 + seed * 7) % h);
                int x2 = (int) ((i * 67 + seed * 3) % w);
                int y2 = (int) ((i * 43 + seed * 9) % h);
                int c = ((i * 61) & 0xff) << 16 | (((i * 97) & 0xff) << 8) | ((i * 131) & 0xff);
                g.setColor(c);
                g.drawLine(x1, y1, x2, y2);
            }

            for (int i = 0; i < TRIS; i++) {
                int cx = (int) ((seed * 5 + i * 47) % w);
                int cy = (int) ((seed * 7 + i * 31) % h);
                int d = 12 + (i % 18);
                g.setColor(((i * 53) & 0xff) << 16 | ((i * 89) & 0xff) << 8 | ((i * 17) & 0xff));
                g.fillTriangle(cx, cy - d, cx - d, cy + d, cx + d, cy + d);
            }

            g.setColor(0x0c1020);
            g.fillRect(0, 0, w, 20);
            g.setColor(0xffffff);
            g.setFont(Font.getDefaultFont());
            g.drawString("2D BENCH  " + fps + " FPS  F#" + frameNo, 4, 4, Graphics.TOP | Graphics.LEFT);
            g.drawString("rects=" + RECTS + " lines=" + LINES + " tris=" + TRIS, 4, h - 16, Graphics.TOP | Graphics.LEFT);

            repaint();
        }

        protected void keyPressed(int keyCode) {
            if (keyCode == KEY_NUM5 || keyCode == FIRE) {
                frames = 0;
                lastReport = 0;
                fps = 0;
            }
            repaint();
        }
    }
}
