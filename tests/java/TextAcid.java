import javax.microedition.midlet.*;
import javax.microedition.lcdui.*;

/**
 * text-acid: 固定 240x320 画面、纯白底黑字，用于中文/ASCII 字体度量与字形对比。
 * 不依赖任何资源文件或商业内容。
 */
public class TextAcid extends MIDlet {
    private AcidCanvas canvas;

    protected void startApp() {
        if (canvas == null) canvas = new AcidCanvas();
        Display.getDisplay(this).setCurrent(canvas);
    }
    protected void pauseApp() {}
    protected void destroyApp(boolean unconditional) {}

    static final class AcidCanvas extends Canvas {
        AcidCanvas() {
            setFullScreenMode(true);
        }

        protected void paint(Graphics g) {
            int w = getWidth(), h = getHeight();
            g.setColor(0xffffff);
            g.fillRect(0, 0, w, h);
            g.setColor(0x000000);
            Font def = Font.getDefaultFont();
            g.setFont(def);
            int x = 4;
            g.drawString("TEXT ACID 240x320", x, 2, Graphics.TOP | Graphics.LEFT);
            g.drawString("ABCDEFGHIJKLMNOPQRSTUVWXYZ", x, 16, Graphics.TOP | Graphics.LEFT);
            g.drawString("abcdefghijklmnopqrstuvwxyz", x, 30, Graphics.TOP | Graphics.LEFT);
            g.drawString("0123456789 .,!?:;+-*/=()[]#%&@", x, 44, Graphics.TOP | Graphics.LEFT);
            g.drawString("新的故事 开始游戏 读取进度", x, 58, Graphics.TOP | Graphics.LEFT);
            g.drawString("操作说明 游戏设置 退出游戏", x, 72, Graphics.TOP | Graphics.LEFT);
            g.drawString("A中B文 123 测试 OK", x, 86, Graphics.TOP | Graphics.LEFT);
            g.drawString("，。！？：；“”‘’（）【】《》", x, 100, Graphics.TOP | Graphics.LEFT);
            g.drawString("—…·×÷°±§ ＡＢＣ１２", x, 114, Graphics.TOP | Graphics.LEFT);
            g.drawString("龘囧鎏喆丨丶丿乀", x, 128, Graphics.TOP | Graphics.LEFT);
            g.drawString("今夕何夕 见此良人 子兮子兮", x, 142, Graphics.TOP | Graphics.LEFT);
            g.drawString("左", x, 156, Graphics.TOP | Graphics.LEFT);
            g.drawString("中", w / 2, 156, Graphics.TOP | Graphics.HCENTER);
            g.drawString("右", w - x, 156, Graphics.TOP | Graphics.RIGHT);
            g.drawString("逐字A文", x, 170, Graphics.TOP | Graphics.LEFT);
            String chars = "逐字A文";
            int cx = 120;
            for (int i = 0; i < chars.length(); i++) {
                String ch = chars.substring(i, i + 1);
                g.drawString(ch, cx, 170, Graphics.TOP | Graphics.LEFT);
                cx += def.charWidth(chars.charAt(i));
            }

            Font small = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_SMALL);
            Font medium = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_MEDIUM);
            Font large = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_LARGE);
            g.setFont(small);
            g.drawString("小号 Small 中文 123", x, 186, Graphics.TOP | Graphics.LEFT);
            g.setFont(medium);
            g.drawString("中号 Medium 中文 123", x, 200, Graphics.TOP | Graphics.LEFT);
            g.setFont(large);
            g.drawString("大号 Large 中文 123", x, 216, Graphics.TOP | Graphics.LEFT);

            g.setFont(Font.getFont(Font.FACE_SYSTEM, Font.STYLE_BOLD, Font.SIZE_MEDIUM));
            g.drawString("粗体 中文 ABC 123", x, 240, Graphics.TOP | Graphics.LEFT);
            g.setFont(Font.getFont(Font.FACE_SYSTEM, Font.STYLE_ITALIC, Font.SIZE_MEDIUM));
            g.drawString("斜体 中文 ABC 123", x, 254, Graphics.TOP | Graphics.LEFT);
            g.setFont(Font.getFont(Font.FACE_SYSTEM, Font.STYLE_UNDERLINED, Font.SIZE_MEDIUM));
            g.drawString("下划线 中文 ABC", x, 268, Graphics.TOP | Graphics.LEFT);

            g.setFont(def);
            g.setClip(4, 282, 100, 16);
            g.drawString("裁剪测试 CLIP TEST", x, 284, Graphics.TOP | Graphics.LEFT);
            g.setClip(0, 0, w, h);

            g.drawString("END 0123456789", x, 302, Graphics.TOP | Graphics.LEFT);
        }
    }
}
