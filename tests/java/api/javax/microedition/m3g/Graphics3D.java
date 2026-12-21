package javax.microedition.m3g;

/** 编译桩：M3G Graphics3D。 */
public class Graphics3D {
    public static Graphics3D getInstance() {
        return new Graphics3D();
    }

    public void bindTarget(Object target) {}

    public void releaseTarget() {}

    public void render(World world) {}

    public void render(Node node, Transform transform) {}

    public void render(VertexBuffer vertices, IndexBuffer triangles, Appearance appearance, Transform transform) {}
}
