package javax.microedition.lcdui;

import javax.microedition.midlet.MIDlet;

/** 编译桩：Display。 */
public class Display {
    public static Display getDisplay(MIDlet midlet) {
        return new Display();
    }

    public void setCurrent(Displayable next) {}

    public Displayable getCurrent() {
        return null;
    }
}
