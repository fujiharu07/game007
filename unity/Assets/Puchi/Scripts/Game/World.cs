// ぷちはじき Unity 試作 — 座標の変換と、共通の素材（材質・エフェクト用のテクスチャ）
using System.Collections.Generic;
using UnityEngine;

namespace Puchi.Game
{
    public static class World
    {
        // sim の 1 論理 px = 0.01 ワールド単位。sim は y 下向き、Unity は y 上向きなので反転する
        public const float PxToUnit = 0.01f;
        public static Vector3 Pos(float x, float y, float z = 0) => new Vector3(x * PxToUnit, -y * PxToUnit, z);
    }

    // 並び順（手前ほど大きい）
    public static class Order
    {
        public const int BgFar = -100, Bg = -90, BgDeco = -80, Plat = -40, Floor = -30;
        public const int FighterBack = 0, Fighter = 10, FxBelow = 5, Fx = 40, FxTop = 60, Tag = 80;
    }

    public static class Mats
    {
        static Material lit, unlit, add;
        public static Material Lit => lit ? lit : lit = Resources.Load<Material>("PuchiSpriteLit");
        public static Material Unlit => unlit ? unlit : unlit = Resources.Load<Material>("PuchiSpriteUnlit");
        public static Material Additive => add ? add : add = Resources.Load<Material>("PuchiAdditive");
    }

    // エフェクトに使う小さなテクスチャ。起動時に手続きで作る
    public static class Tex
    {
        static readonly Dictionary<string, Sprite> sprites = new Dictionary<string, Sprite>();
        const float Ppu = 100;

        static Sprite Cache(string key, System.Func<Sprite> make)
        {
            if (!sprites.TryGetValue(key, out var s)) sprites[key] = s = make();
            return s;
        }

        // 1×1 の白（四角形を色つきで並べるのに使う）。1 ワールド単位の大きさにする
        public static Sprite White => Cache("white", () =>
        {
            var t = new Texture2D(4, 4, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            var c = new Color[16];
            for (int i = 0; i < 16; i++) c[i] = Color.white;
            t.SetPixels(c);
            t.Apply();
            return Sprite.Create(t, new Rect(0, 0, 4, 4), new Vector2(0.5f, 0.5f), 4);
        });

        // 中心が明るく外へなめらかに消える丸（光・煙・粒）
        public static Sprite Glow => Cache("glow", () => Radial(64, r => Mathf.Pow(Mathf.Clamp01(1 - r), 2.2f)));
        public static Sprite SoftDot => Cache("softdot", () => Radial(32, r => Mathf.Clamp01((1 - r) * 3)));
        // 輪：芯の線と外へのぼかし。画像の縁（r = 1）で必ず 0 になるようにして、四角い縁が見えないようにする
        public static Sprite Ring => Cache("ring", () => Radial(128, r => (Mathf.Clamp01(1 - Mathf.Abs(r - 0.8f) * 9) + 0.25f * Mathf.Clamp01(1 - Mathf.Abs(r - 0.8f) * 4)) * Mathf.Clamp01((1 - r) * 8)));

        static Sprite Radial(int size, System.Func<float, float> alpha)
        {
            var t = new Texture2D(size, size, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            var c = new Color[size * size];
            for (int y = 0; y < size; y++)
            for (int x = 0; x < size; x++)
            {
                float dx = (x + 0.5f) / size * 2 - 1, dy = (y + 0.5f) / size * 2 - 1;
                c[y * size + x] = new Color(1, 1, 1, alpha(Mathf.Sqrt(dx * dx + dy * dy)));
            }
            t.SetPixels(c);
            t.Apply();
            return Sprite.Create(t, new Rect(0, 0, size, size), new Vector2(0.5f, 0.5f), size);
        }

        // 星（4 つ角・5 つ角）。1 ワールド単位の大きさ
        public static Sprite Star4 => Cache("star4", () => Shape(r => r.Fill(Shapes.Star(Vector2.zero, 0.5f, 0.13f, 4), Color.white)));
        public static Sprite Star5 => Cache("star5", () => Shape(r => r.Fill(Shapes.Star(Vector2.zero, 0.5f, 0.21f, 5), Color.white)));
        public static Sprite Diamond => Cache("diamond", () => Shape(r =>
        {
            var d = new List<Vector2> { new Vector2(0, -0.5f), new Vector2(0.36f, 0), new Vector2(0, 0.5f), new Vector2(-0.36f, 0) };
            r.Fill(d, p => Color.Lerp(Color.white, new Color(0.75f, 0.75f, 0.8f), Mathf.InverseLerp(-0.5f, 0.5f, p.y)));
            r.Fill(new List<Vector2> { new Vector2(0, -0.42f), new Vector2(0.2f, -0.06f), new Vector2(0, 0.0f), new Vector2(-0.12f, -0.1f) }, new Color(1, 1, 1, 0.6f));
        }));
        // 水のしずく（右向きに飛ぶ形）
        public static Sprite Drop => Cache("drop", () => Shape(r =>
        {
            var l = new List<Vector2> { new Vector2(0.5f, 0) };
            Shapes.Cubic(l, new Vector2(0.5f, 0), new Vector2(0.1f, -0.3f), new Vector2(-0.45f, -0.3f), new Vector2(-0.45f, 0));
            Shapes.Cubic(l, new Vector2(-0.45f, 0), new Vector2(-0.45f, 0.3f), new Vector2(0.1f, 0.3f), new Vector2(0.5f, 0));
            l.RemoveAt(l.Count - 1);
            r.FillStroked(l, p => Color.Lerp(Pal.Hex("#e6f8ff"), Pal.Hex("#5cc3ff"), Mathf.InverseLerp(-0.3f, 0.3f, p.y)), Pal.Hex("#1f78c4"), 0.06f);
            r.Fill(Shapes.Ellipse(new Vector2(-0.12f, -0.1f), 0.12f, 0.06f, -0.3f), new Color(1, 1, 1, 0.85f));
        }));
        // 炎（上向き）。拳のまわりや突進の尾に使う
        public static Sprite FlameUp => Cache("flame", () => Shape(r =>
        {
            Color ci = Pal.Hex("#ffe066"), co = Pal.Hex("#ff5a1f");
            r.Fill(Shapes.Flame(0, 0.45f, 0.75f, 0.95f), p => Color.Lerp(ci, co, Mathf.InverseLerp(-0.5f, 0.45f, p.y)));
        }));
        // 炎の拳（右向き）
        public static Sprite Fist => Cache("fist", () => Shape(r =>
        {
            r.FillStroked(Shapes.Ellipse(Vector2.zero, 0.36f, 0.32f), p => Color.Lerp(Pal.Hex("#ffc27a"), Pal.Hex("#ff7a2a"), Mathf.InverseLerp(-0.3f, 0.3f, p.y)), Pal.Hex("#a8341a"), 0.07f);
            for (int i = -1; i <= 1; i++) r.Stroke(new List<Vector2> { new Vector2(0.12f, i * 0.12f), new Vector2(0.3f, i * 0.12f) }, Pal.Hex("#a8341a"), 0.05f);
        }));

        static Sprite Shape(System.Action<Raster> draw, int px = 64)
        {
            var r = new Raster(-0.5f, -0.5f, 0.5f, 0.5f, px);
            draw(r);
            return r.ToSprite("fx", Vector2.zero, px);
        }

        // 上から下への縦グラデーション（背景の壁・空）
        public static Sprite VGradient(string key, Color top, Color bottom) => Cache("vg_" + key, () =>
        {
            const int h = 128;
            var t = new Texture2D(2, h, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            var c = new Color[2 * h];
            for (int y = 0; y < h; y++) c[y * 2] = c[y * 2 + 1] = Color.Lerp(bottom, top, y / (h - 1f));
            t.SetPixels(c);
            t.Apply();
            return Sprite.Create(t, new Rect(0, 0, 2, h), new Vector2(0.5f, 0.5f), 2, 0, SpriteMeshType.FullRect);
        });
    }
}
