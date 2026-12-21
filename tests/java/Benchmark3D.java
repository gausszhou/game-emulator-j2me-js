import javax.microedition.midlet.*;
import javax.microedition.lcdui.*;
import javax.microedition.m3g.*;

/**
 * benchmark_3d: M3G 软件光栅器性能测试。
 *
 * 场景是 16x16 个带棋盘格纹理的四边形（512 个三角形），每帧旋转网格并渲染。
 * 屏幕左上角显示实时 FPS；按 FIRE / 5 重置统计。
 */
public class Benchmark3D extends MIDlet {
    private BenchCanvas canvas;

    protected void startApp() {
        if (canvas == null) canvas = new BenchCanvas();
        Display.getDisplay(this).setCurrent(canvas);
    }
    protected void pauseApp() {}
    protected void destroyApp(boolean unconditional) {}

    static final class BenchCanvas extends Canvas {
        private static final int GRID = 16;
        private final Graphics3D g3d = Graphics3D.getInstance();
        private final World world;
        private final Mesh mesh;
        private long frameNo;
        private long frames;
        private long lastReport;
        private int fps;

        BenchCanvas() {
            setFullScreenMode(true);
            world = buildWorld();
            mesh = findMesh(world);
        }

        private static Mesh findMesh(World w) {
            for (int i = 0; i < w.getChildCount(); i++) {
                Node n = w.getChild(i);
                if (n instanceof Mesh) return (Mesh) n;
            }
            return null;
        }

        private static World buildWorld() {
            int quads = GRID * GRID;
            int vertexCount = quads * 4;
            short[] positions = new short[vertexCount * 3];
            short[] texCoords = new short[vertexCount * 2];
            int[] stripLengths = new int[quads];
            int v = 0;
            int t = 0;
            int q = 0;
            for (int y = 0; y < GRID; y++) {
                for (int x = 0; x < GRID; x++) {
                    int x0 = (int) (((long) x * 6000 / GRID) - 3000);
                    int x1 = (int) (((long) (x + 1) * 6000 / GRID) - 3000);
                    int y0 = (int) (((long) y * 6000 / GRID) - 3000);
                    int y1 = (int) (((long) (y + 1) * 6000 / GRID) - 3000);
                    positions[v * 3] = (short) x0;
                    positions[v * 3 + 1] = (short) y0;
                    positions[v * 3 + 2] = -5000;
                    positions[(v + 1) * 3] = (short) x1;
                    positions[(v + 1) * 3 + 1] = (short) y0;
                    positions[(v + 1) * 3 + 2] = -5000;
                    positions[(v + 2) * 3] = (short) x0;
                    positions[(v + 2) * 3 + 1] = (short) y1;
                    positions[(v + 2) * 3 + 2] = -5000;
                    positions[(v + 3) * 3] = (short) x1;
                    positions[(v + 3) * 3 + 1] = (short) y1;
                    positions[(v + 3) * 3 + 2] = -5000;
                    for (int k = 0; k < 4; k++) {
                        texCoords[(v + k) * 2] = (short) ((k == 1 || k == 3) ? 1000 : 0);
                        texCoords[(v + k) * 2 + 1] = (short) ((k >= 2) ? 1000 : 0);
                    }
                    v += 4;
                    stripLengths[q++] = 4;
                }
            }
            VertexArray posArray = new VertexArray(vertexCount, 3, 2);
            posArray.set(0, vertexCount, positions);
            VertexArray texArray = new VertexArray(vertexCount, 2, 2);
            texArray.set(0, vertexCount, texCoords);

            VertexBuffer buffer = new VertexBuffer();
            buffer.setPositions(posArray, 0.001f, new float[] { 0f, 0f, 0f });
            buffer.setTexCoords(0, texArray, 0.001f, new float[] { 0f, 0f, 0f });

            byte[] pixels = new byte[64 * 64 * 4];
            for (int py = 0; py < 64; py++) {
                for (int px = 0; px < 64; px++) {
                    int base = (py * 64 + px) * 4;
                    boolean checker = (((px >> 4) ^ (py >> 4)) & 1) != 0;
                    pixels[base] = (byte) (checker ? 230 : 40);
                    pixels[base + 1] = (byte) (checker ? 90 : 180);
                    pixels[base + 2] = (byte) (checker ? 40 : 230);
                    pixels[base + 3] = (byte) 255;
                }
            }
            Image2D image = new Image2D(Image2D.RGBA, 64, 64, pixels);
            Texture2D texture = new Texture2D(image);
            Appearance appearance = new Appearance();
            appearance.setTexture(0, texture);

            IndexBuffer strip = new TriangleStripArray(0, stripLengths);
            Mesh mesh = new Mesh(buffer, strip, appearance);

            Camera camera = new Camera();
            camera.setPerspective(60f, 0.75f, 0.5f, 100f);
            Background background = new Background();
            background.setColor(0xff101018);

            World world = new World();
            world.addChild(camera);
            world.addChild(mesh);
            world.setActiveCamera(camera);
            world.setBackground(background);
            return world;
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

            g3d.bindTarget(g);
            g3d.render(world);
            g3d.releaseTarget();
            if (mesh != null) mesh.postRotate(3f, 0f, 0f, 1f);

            int w = getWidth();
            int h = getHeight();
            g.setColor(0x101018);
            g.fillRect(0, 0, w, 18);
            g.setColor(0xffffff);
            g.setFont(Font.getDefaultFont());
            g.drawString("3D BENCH  " + fps + " FPS  F#" + frameNo, 4, 2, Graphics.TOP | Graphics.LEFT);
            g.drawString("quads=" + (GRID * GRID) + " tris=" + (GRID * GRID * 2), 4, h - 16, Graphics.TOP | Graphics.LEFT);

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
