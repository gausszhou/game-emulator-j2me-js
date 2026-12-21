package javax.microedition.lcdui;

/** 编译桩：Displayable 基类。 */
public abstract class Displayable {
    public boolean isShown() {
        return false;
    }

    public int getWidth() {
        return 0;
    }

    public int getHeight() {
        return 0;
    }
}
