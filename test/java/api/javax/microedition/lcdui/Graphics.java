package javax.microedition.lcdui;

/** 编译桩：Graphics。 */
public class Graphics {
    public static final int HCENTER = 1;
    public static final int VCENTER = 2;
    public static final int LEFT = 4;
    public static final int RIGHT = 8;
    public static final int TOP = 16;
    public static final int BOTTOM = 32;
    public static final int BASELINE = 64;

    public void setColor(int rgb) {}

    public void setColor(int red, int green, int blue) {}

    public void fillRect(int x, int y, int width, int height) {}

    public void drawLine(int x1, int y1, int x2, int y2) {}

    public void drawRect(int x, int y, int width, int height) {}

    public void fillTriangle(int x1, int y1, int x2, int y2, int x3, int y3) {}

    public void fillRoundRect(int x, int y, int width, int height, int arcWidth, int arcHeight) {}

    public void setAlpha(int alpha) {}

    public void drawString(String str, int x, int y, int anchor) {}

    public void setFont(Font font) {}

    public void setClip(int x, int y, int width, int height) {}

    public void translate(int x, int y) {}
}
