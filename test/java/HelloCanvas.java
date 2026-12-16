import javax.microedition.lcdui.Canvas;
import javax.microedition.lcdui.Display;
import javax.microedition.lcdui.Graphics;
import javax.microedition.midlet.MIDlet;

/**
 * hello-canvas：内置演示 MIDlet，画深色背景与居中的 "HI"，任意按键反色。
 *
 * 该源码由 `scripts/build-demo-jar.mjs` 编译并打包为
 * `apps/web/public/hello-canvas.jar`；不依赖任何资源文件或商业内容。
 */
public class HelloCanvas extends MIDlet {
    private DemoCanvas canvas;

    protected void startApp() {
        if (canvas == null) canvas = new DemoCanvas();
        Display.getDisplay(this).setCurrent(canvas);
    }

    protected void pauseApp() {}

    protected void destroyApp(boolean unconditional) {}

    static final class DemoCanvas extends Canvas {
        private int color = 0xffffff;

        protected void paint(Graphics g) {
            int w = getWidth();
            int h = getHeight();
            g.setColor(0x102030);
            g.fillRect(0, 0, w, h);
            g.setColor(color);
            // 默认字体高 8px；用 TOP 锚点上移半行，等价于垂直居中。
            g.drawString("HI", w / 2, h / 2 - 4, Graphics.HCENTER | Graphics.TOP);
        }

        protected void keyPressed(int keyCode) {
            color = 0xffffff - color;
            repaint();
        }
    }
}
