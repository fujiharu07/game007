// ぷちはじき Unity 試作 — 手続きで絵を作る小さなラスタライザ
// 外部の画像を使わず、JS 版の Canvas の描き方（多角形・楕円・ベジェ・グラデーション）を C# でなぞって Texture2D を作る。
// 4×4 の縦横サブサンプルで縁をなめらかにする（スキャンラインで多角形を塗り、被覆率をアルファにする）。
using System;
using System.Collections.Generic;
using UnityEngine;

namespace Puchi.Game
{
    public sealed class Raster
    {
        const int SS = 4;
        public readonly int W, H;
        readonly Color[] px;
        readonly float[] cover;
        // 描画座標 → ピクセル座標。座標は y 下向き（Canvas と同じ）で書き、Texture2D に移すときに上下を反転する
        readonly float ox, oy, k;

        // 描画座標の範囲 [x0, x1] × [y0, y1] を、1 単位 = scale ピクセルで写す
        public Raster(float x0, float y0, float x1, float y1, float scale)
        {
            k = scale;
            ox = -x0 * scale;
            oy = -y0 * scale;
            W = Mathf.CeilToInt((x1 - x0) * scale);
            H = Mathf.CeilToInt((y1 - y0) * scale);
            px = new Color[W * H];
            cover = new float[W * H];
        }

        public Vector2 ToPx(Vector2 p) => new Vector2(ox + p.x * k, oy + p.y * k);

        // 多角形（偶奇規則）を塗る。paint は描画座標を受け取って色を返す
        public void Fill(List<Vector2> pts, Func<Vector2, Color> paint)
        {
            if (pts.Count < 3) return;
            var p = new Vector2[pts.Count];
            float minY = float.MaxValue, maxY = float.MinValue, minX = float.MaxValue, maxX = float.MinValue;
            for (int i = 0; i < pts.Count; i++)
            {
                p[i] = ToPx(pts[i]) * SS;
                minY = Mathf.Min(minY, p[i].y);
                maxY = Mathf.Max(maxY, p[i].y);
                minX = Mathf.Min(minX, p[i].x);
                maxX = Mathf.Max(maxX, p[i].x);
            }
            // 形の外接矩形（ピクセル）だけを扱う
            int bx0 = Mathf.Clamp(Mathf.FloorToInt(minX / SS) - 1, 0, W - 1), bx1 = Mathf.Clamp(Mathf.CeilToInt(maxX / SS) + 1, 0, W - 1);
            int by0 = Mathf.Clamp(Mathf.FloorToInt(minY / SS) - 1, 0, H - 1), by1 = Mathf.Clamp(Mathf.CeilToInt(maxY / SS) + 1, 0, H - 1);
            if (maxX < 0 || maxY < 0 || minX > W * SS || minY > H * SS) return;
            for (int y = by0; y <= by1; y++) Array.Clear(cover, y * W + bx0, bx1 - bx0 + 1);
            int sy0 = Mathf.Max(0, Mathf.FloorToInt(minY)), sy1 = Mathf.Min(H * SS - 1, Mathf.CeilToInt(maxY));
            var xs = new List<float>(16);
            float inc = 1f / (SS * SS);
            for (int sy = sy0; sy <= sy1; sy++)
            {
                float y = sy + 0.5f;
                xs.Clear();
                for (int i = 0, j = p.Length - 1; i < p.Length; j = i++)
                {
                    var a = p[i];
                    var b = p[j];
                    if ((a.y > y) != (b.y > y)) xs.Add(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x));
                }
                xs.Sort();
                int row = (sy / SS) * W;
                for (int n = 0; n + 1 < xs.Count; n += 2)
                {
                    int sx0 = Mathf.Max(0, Mathf.CeilToInt(xs[n] - 0.5f));
                    int sx1 = Mathf.Min(W * SS - 1, Mathf.FloorToInt(xs[n + 1] - 0.5f));
                    for (int sx = sx0; sx <= sx1; sx++) cover[row + sx / SS] += inc;
                }
            }
            for (int y = by0; y <= by1; y++)
            for (int x = bx0; x <= bx1; x++)
            {
                int i = y * W + x;
                float c = cover[i];
                if (c <= 0) continue;
                var col = paint(new Vector2((x + 0.5f - ox) / k, (y + 0.5f - oy) / k));
                Blend(i, col, Mathf.Min(1, c));
            }
        }

        public void Fill(List<Vector2> pts, Color c) => Fill(pts, _ => c);

        void Blend(int i, Color src, float cov)
        {
            float a = src.a * cov;
            var d = px[i];
            float oa = a + d.a * (1 - a);
            if (oa <= 0) return;
            px[i] = new Color(
                (src.r * a + d.r * d.a * (1 - a)) / oa,
                (src.g * a + d.g * d.a * (1 - a)) / oa,
                (src.b * a + d.b * d.a * (1 - a)) / oa,
                oa);
        }

        // 輪郭を太らせた形を先に塗ってから中を塗ると、線で縁取ったように見える
        public void FillStroked(List<Vector2> pts, Func<Vector2, Color> paint, Color stroke, float width)
        {
            Fill(Offset(pts, width / 2), stroke);
            Fill(pts, paint);
        }

        // 折れ線を太さ width の線として塗る（端は丸）
        public void Stroke(List<Vector2> pts, Color c, float width, bool closed = false)
        {
            int n = pts.Count;
            int segs = closed ? n : n - 1;
            for (int i = 0; i < segs; i++)
            {
                var a = pts[i];
                var b = pts[(i + 1) % n];
                var d = (b - a);
                if (d.sqrMagnitude < 1e-10f) continue;
                var nrm = new Vector2(-d.y, d.x).normalized * (width / 2);
                Fill(new List<Vector2> { a + nrm, b + nrm, b - nrm, a - nrm }, c);
            }
            // 継ぎ目と端を丸で埋める
            foreach (var p in pts) Fill(Shapes.Ellipse(p, width / 2, width / 2, 0, 16), c);
        }

        // 頂点を外向きに押し出す（凸に近い形向け）
        public static List<Vector2> Offset(List<Vector2> pts, float d)
        {
            var area = 0f;
            for (int i = 0, j = pts.Count - 1; i < pts.Count; j = i++) area += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y);
            float s = area > 0 ? 1 : -1;
            var outp = new List<Vector2>(pts.Count);
            for (int i = 0; i < pts.Count; i++)
            {
                var prev = pts[(i - 1 + pts.Count) % pts.Count];
                var next = pts[(i + 1) % pts.Count];
                var t = (next - prev).normalized;
                var nrm = new Vector2(t.y, -t.x) * s;
                outp.Add(pts[i] + nrm * d);
            }
            return outp;
        }

        // 塗った絵を白一色にする（被弾の白い光り用）
        public void Silhouette(Color c)
        {
            for (int i = 0; i < px.Length; i++) px[i] = new Color(c.r, c.g, c.b, px[i].a * c.a);
        }

        public Texture2D ToTexture(string name)
        {
            var tex = new Texture2D(W, H, TextureFormat.RGBA32, false) { name = name, wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear };
            // 縁が黒ずまないよう、透明なピクセルにとなりの色を広げておく（バイリニアで黒が混ざるのを防ぐ）
            for (int pass = 0; pass < 2; pass++)
            {
                var src = (Color[])px.Clone();
                for (int y = 0; y < H; y++)
                for (int x = 0; x < W; x++)
                {
                    int i = y * W + x;
                    if (src[i].a > 0) continue;
                    for (int d = 0; d < 4; d++)
                    {
                        int nx = x + (d == 0 ? 1 : d == 1 ? -1 : 0), ny = y + (d == 2 ? 1 : d == 3 ? -1 : 0);
                        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                        var c = src[ny * W + nx];
                        if (c.a > 0 || (c.r + c.g + c.b) > 0) { px[i] = new Color(c.r, c.g, c.b, 0); break; }
                    }
                }
            }
            var flipped = new Color[px.Length];
            for (int y = 0; y < H; y++) Array.Copy(px, y * W, flipped, (H - 1 - y) * W, W);
            tex.SetPixels(flipped);
            tex.Apply(false, true);
            return tex;
        }

        // pivotDraw: ピボットにする描画座標。ppu: 1 ワールド単位あたりのピクセル数
        public Sprite ToSprite(string name, Vector2 pivotDraw, float ppu)
        {
            var tex = ToTexture(name);
            var pp = ToPx(pivotDraw);
            var sp = Sprite.Create(tex, new Rect(0, 0, W, H), new Vector2(pp.x / W, 1 - pp.y / H), ppu, 0, SpriteMeshType.FullRect);
            sp.name = name;
            return sp;
        }
    }

    // 形を点列で作る（y 下向きの描画座標）
    public static class Shapes
    {
        public static List<Vector2> Ellipse(Vector2 c, float rx, float ry, float rot = 0, int n = 48)
        {
            var l = new List<Vector2>(n);
            float cs = Mathf.Cos(rot), sn = Mathf.Sin(rot);
            for (int i = 0; i < n; i++)
            {
                float a = i * Mathf.PI * 2 / n;
                float x = Mathf.Cos(a) * rx, y = Mathf.Sin(a) * ry;
                l.Add(c + new Vector2(x * cs - y * sn, x * sn + y * cs));
            }
            return l;
        }

        // 弧（start〜end ラジアン、Canvas と同じく y 下向きで時計回り）
        public static List<Vector2> Arc(Vector2 c, float r, float a0, float a1, int n = 24)
        {
            var l = new List<Vector2>(n + 1);
            for (int i = 0; i <= n; i++)
            {
                float a = Mathf.Lerp(a0, a1, i / (float)n);
                l.Add(c + new Vector2(Mathf.Cos(a), Mathf.Sin(a)) * r);
            }
            return l;
        }

        public static void Quad(List<Vector2> l, Vector2 p0, Vector2 c, Vector2 p1, int n = 12)
        {
            for (int i = 1; i <= n; i++)
            {
                float t = i / (float)n, u = 1 - t;
                l.Add(u * u * p0 + 2 * u * t * c + t * t * p1);
            }
        }

        public static void Cubic(List<Vector2> l, Vector2 p0, Vector2 c0, Vector2 c1, Vector2 p1, int n = 16)
        {
            for (int i = 1; i <= n; i++)
            {
                float t = i / (float)n, u = 1 - t;
                l.Add(u * u * u * p0 + 3 * u * u * t * c0 + 3 * u * t * t * c1 + t * t * t * p1);
            }
        }

        public static List<Vector2> Star(Vector2 c, float outer, float inner, int points = 5, float rot = 0)
        {
            var l = new List<Vector2>();
            for (int i = 0; i < points * 2; i++)
            {
                float a = -Mathf.PI / 2 + rot + i * Mathf.PI / points;
                float r = i % 2 == 0 ? outer : inner;
                l.Add(c + new Vector2(Mathf.Cos(a), Mathf.Sin(a)) * r);
            }
            return l;
        }

        // JS 版 characters.js の flame()：下が広く上がとがった炎
        public static List<Vector2> Flame(float x, float baseY, float w, float h)
        {
            var l = new List<Vector2> { new Vector2(x, baseY - h) };
            Quad(l, new Vector2(x, baseY - h), new Vector2(x + w * 0.7f, baseY - h * 0.4f), new Vector2(x + w * 0.5f, baseY));
            l.Add(new Vector2(x - w * 0.5f, baseY));
            Quad(l, new Vector2(x - w * 0.5f, baseY), new Vector2(x - w * 0.7f, baseY - h * 0.4f), new Vector2(x, baseY - h));
            l.RemoveAt(l.Count - 1);
            return l;
        }

        public static List<Vector2> Rect(float x0, float y0, float x1, float y1) =>
            new List<Vector2> { new Vector2(x0, y0), new Vector2(x1, y0), new Vector2(x1, y1), new Vector2(x0, y1) };

        public static List<Vector2> RoundRect(float x, float y, float w, float h, float r, int n = 6)
        {
            var l = new List<Vector2>();
            void corner(float cx, float cy, float a0)
            {
                for (int i = 0; i <= n; i++)
                {
                    float a = a0 + i * (Mathf.PI / 2) / n;
                    l.Add(new Vector2(cx + Mathf.Cos(a) * r, cy + Mathf.Sin(a) * r));
                }
            }
            corner(x + w - r, y + r, -Mathf.PI / 2);
            corner(x + w - r, y + h - r, 0);
            corner(x + r, y + h - r, Mathf.PI / 2);
            corner(x + r, y + r, Mathf.PI);
            return l;
        }
    }

    public static class Pal
    {
        public static Color Hex(string hex, float a = 1)
        {
            ColorUtility.TryParseHtmlString(hex, out var c);
            c.a = a;
            return c;
        }
        public static Color Lighten(Color c, float t) => Color.Lerp(c, Color.white, t);
        public static Color Darken(Color c, float t) => Color.Lerp(c, Color.black, t);
        public static Color Rgba(int r, int g, int b, float a) => new Color(r / 255f, g / 255f, b / 255f, a);
    }
}
