import javax.microedition.midlet.*;
import javax.microedition.lcdui.*;

/**
 * key-test: 屏幕上显示最近一次按键的文本与键码，并保留最近若干次按键记录。
 * 用于对比本模拟器与 KEmulator 的键码/按键映射是否一致。
 */
public class KeyTest extends MIDlet {
    private KeyCanvas canvas;

    protected void startApp() {
        if (canvas == null) canvas = new KeyCanvas(this);
        Display.getDisplay(this).setCurrent(canvas);
    }
    protected void pauseApp() {}
    protected void destroyApp(boolean unconditional) {}

    static final class KeyCanvas extends Canvas {
        static final int KEY_SOFT1 = -6;
        static final int KEY_SOFT2 = -7;
        static final int KEY_SOFT3 = -8;
        private final KeyTest midlet;
        private int lastCode = Integer.MIN_VALUE;
        private String lastLabel = "-";
        private String lastKind = "NONE";
        private final String[] history = new String[8];
        private int historyCount = 0;

        KeyCanvas(KeyTest midlet) {
            this.midlet = midlet;
            setFullScreenMode(true);
        }

        protected void paint(Graphics g) {
            int w = getWidth(), h = getHeight();
            g.setColor(0xffffff);
            g.fillRect(0, 0, w, h);
            g.setColor(0x000000);
            Font titleFont = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_BOLD, Font.SIZE_MEDIUM);
            Font textFont = Font.getDefaultFont();
            g.setFont(titleFont);
            g.drawString("KEY TEST", w / 2, 8, Graphics.TOP | Graphics.HCENTER);
            g.setFont(textFont);
            g.drawString("press any key", w / 2, 26, Graphics.TOP | Graphics.HCENTER);
            g.drawLine(8, 38, w - 8, 38);
            g.setFont(titleFont);
            g.drawString(lastLabel, w / 2, 52, Graphics.TOP | Graphics.HCENTER);
            g.setFont(textFont);
            g.drawString("code: " + lastCode, w / 2, 74, Graphics.TOP | Graphics.HCENTER);
            g.drawString("kind: " + lastKind, w / 2, 88, Graphics.TOP | Graphics.HCENTER);
            g.drawLine(8, 106, w - 8, 106);
            g.drawString("history (newest last):", 8, 116, Graphics.TOP | Graphics.LEFT);
            int y = 132;
            int start = Math.max(0, historyCount - 8);
            for (int i = start; i < historyCount; i++) {
                g.drawString(history[i % history.length], 8, y, Graphics.TOP | Graphics.LEFT);
                y += 14;
            }
        }

        protected void keyPressed(int keyCode) {
            lastCode = keyCode;
            lastLabel = labelFor(keyCode);
            lastKind = kindFor(keyCode);
            history[historyCount % history.length] = "[" + lastCode + "] " + lastLabel;
            historyCount++;
            repaint();
        }

        protected void keyReleased(int keyCode) {
            repaint();
        }

        private static String labelFor(int code) {
            switch (code) {
                case KeyCanvas.KEY_NUM0: return "0";
                case KeyCanvas.KEY_NUM1: return "1";
                case KeyCanvas.KEY_NUM2: return "2";
                case KeyCanvas.KEY_NUM3: return "3";
                case KeyCanvas.KEY_NUM4: return "4";
                case KeyCanvas.KEY_NUM5: return "5";
                case KeyCanvas.KEY_NUM6: return "6";
                case KeyCanvas.KEY_NUM7: return "7";
                case KeyCanvas.KEY_NUM8: return "8";
                case KeyCanvas.KEY_NUM9: return "9";
                case KeyCanvas.KEY_STAR: return "*";
                case KeyCanvas.KEY_POUND: return "#";
                case KeyCanvas.UP: return "UP";
                case KeyCanvas.DOWN: return "DOWN";
                case KeyCanvas.LEFT: return "LEFT";
                case KeyCanvas.RIGHT: return "RIGHT";
                case KeyCanvas.FIRE: return "FIRE";
                case -6: return "CALL";
                case -7: return "HANGUP";
                case -8: return "SOFT3";
                // 部分设备/模拟器把通话与挂断键映射到其他负键码。
                case -10: return "CALL";
                case -11: return "HANGUP";
                case -12: return "CALL";
                case -13: return "HANGUP";
                default:
                    if (code >= 32 && code <= 126) return String.valueOf((char) code);
                    return "KEY " + code;
            }
        }

        private static String kindFor(int code) {
            switch (code) {
                case KeyCanvas.UP:
                case KeyCanvas.DOWN:
                case KeyCanvas.LEFT:
                case KeyCanvas.RIGHT: return "ARROW";
                case KeyCanvas.FIRE: return "FIRE";
                case -8: return "SOFTKEY";
                case -6:
                case -7:
                case -10:
                case -11:
                case -12:
                case -13: return "CALL/END";
                default:
                    if (code >= KeyCanvas.KEY_NUM0 && code <= KeyCanvas.KEY_NUM9
                            || code == KeyCanvas.KEY_STAR || code == KeyCanvas.KEY_POUND) return "DIGIT";
                    return "OTHER";
            }
        }
    }
}
