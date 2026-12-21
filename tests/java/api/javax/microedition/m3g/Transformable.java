package javax.microedition.m3g;

/** 编译桩：M3G Transformable。 */
public abstract class Transformable extends Object3D {
    public void setTranslation(float tx, float ty, float tz) {}
    public void postRotate(float angle, float ax, float ay, float az) {}
    public void setScale(float sx, float sy, float sz) {}
    public void setTransform(Transform transform) {}
    public void getTransform(Transform transform) {}
}
