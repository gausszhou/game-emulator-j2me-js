package javax.microedition.midlet;

/** 编译桩：MIDP MIDlet 基类（仅用于 tests/java 下的 MIDlet 编译）。 */
public abstract class MIDlet {
    protected MIDlet() {}

    protected abstract void startApp() throws MIDletStateChangeException;

    protected abstract void pauseApp();

    protected abstract void destroyApp(boolean unconditional) throws MIDletStateChangeException;

    public final void notifyDestroyed() {}

    public final void notifyPaused() {}

    public final boolean isPaused() {
        return false;
    }

    public final String getAppProperty(String key) {
        return null;
    }

    public final void resumeRequest() {}
}
