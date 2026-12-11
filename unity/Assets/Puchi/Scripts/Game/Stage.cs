// ぷちはじき Unity 試作 — ステージ（JS 版と同じ部屋・足場の配置。見た目は 2D ライトで照らす）
// 色は JS 版 battle.js の背景の色をそのまま使う。部屋はグローバルライト（GameBoot）で照らし、
// 壁のランプ・窓の月明かりは加算のグローで描く（WebGL ではポイントライトで色がくずれたため）。
using System.Collections.Generic;
using Puchi.Sim;
using UnityEngine;

namespace Puchi.Game
{
    public static class Stage
    {
        public static SpriteRenderer Quad(Transform parent, Sprite sp, Vector2 center, Vector2 size, Color c, int order, Material mat = null, string name = "quad")
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = center;
            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = sp;
            sr.color = c;
            sr.sortingOrder = order;
            sr.sharedMaterial = mat ? mat : Mats.Lit;
            var b = sp.bounds.size;
            go.transform.localScale = new Vector3(size.x / b.x, size.y / b.y, 1);
            return sr;
        }

        // sim の矩形（論理 px、y 下向き）をそのまま置く
        static SpriteRenderer Rect(Transform p, float x0, float y0, float x1, float y1, Color c, int order, Material mat = null, string name = "rect")
        {
            var a = World.Pos(x0, y0);
            var b = World.Pos(x1, y1);
            return Quad(p, Tex.White, (a + b) / 2, new Vector2(Mathf.Abs(b.x - a.x), Mathf.Abs(b.y - a.y)), c, order, mat, name);
        }

        public static List<SpriteRenderer> Build(Transform root)
        {
            var lamps = new List<SpriteRenderer>();
            var R = BattleSim.Room;
            const float F = 60; // 部屋のまわりの枠の太さ

            // 枠（レンガの壁）
            Rect(root, R.left - F, R.top - F, R.right + F, R.bottom + 80, Pal.Hex("#2a2150"), Order.BgFar, null, "frame");
            for (float y = R.top - F; y < R.bottom; y += 24)
            {
                Rect(root, R.left - F, y, R.right + F, y + 2, Pal.Rgba(20, 14, 40, 0.55f), Order.BgFar + 1);
                float off = ((int)((y - R.top) / 24) % 2) * 28;
                for (float x = R.left - F + off; x < R.right + F; x += 56)
                {
                    if (y >= R.top && x > R.left && x < R.right) continue; // 壁に隠れる所は置かない
                    Rect(root, x, y, x + 2, y + 24, Pal.Rgba(20, 14, 40, 0.4f), Order.BgFar + 1);
                }
            }

            // 壁：上が暗く下が明るい紫のグラデーションと、縦の帯
            var wa = World.Pos(R.left, R.top);
            var wb = World.Pos(R.right, R.bottom);
            Quad(root, Tex.VGradient("wall", Pal.Hex("#241d4a"), Pal.Hex("#4d3f82")), (wa + wb) / 2, new Vector2(wb.x - wa.x, wa.y - wb.y), Color.white, Order.Bg, null, "wall");
            for (float x = R.left + 40; x < R.right; x += 80) Rect(root, x, R.top, x + 30, R.bottom, Pal.Rgba(255, 255, 255, 0.035f), Order.Bg + 1);
            // ひし形の模様
            for (int row = 0; row < 3; row++)
            for (float x = R.left + 80 + (row % 2) * 125; x < R.right - 40; x += 250)
                Quad(root, Tex.Diamond, World.Pos(x, R.top + 190 + row * 250), new Vector2(0.28f, 0.4f), Pal.Rgba(170, 220, 255, 0.08f), Order.Bg + 2);

            // 丸窓と月（窓は月明かりの青いライトを持つ）
            var win = World.Pos(0, R.top + 235);
            Quad(root, WindowSprite(), win, new Vector2(2.9f, 2.9f), Color.white, Order.BgDeco, Mats.Unlit, "window");
            // 月明かり：窓の下へ広がる青い光（WebGL では Light2D のポイントライトで色がくずれるため、加算のグローで描く）
            Quad(root, Tex.Glow, (Vector2)win + new Vector2(0, -0.5f), new Vector2(6.5f, 5.5f), Pal.Rgba(120, 150, 255, 0.13f), Order.BgDeco - 1, Mats.Additive, "moonlight");

            // 旗（左が青、右が赤）
            foreach (var s in new[] { -1, 1 })
            {
                var pos = World.Pos(s * 560, R.top + 135);
                Quad(root, BannerSprite(s < 0 ? "#3b8fd8" : "#d84a62"), pos, new Vector2(1.1f, 2.9f), Color.white, Order.BgDeco, null, "banner");
            }

            // 壁のランプ
            foreach (var lx in new[] { -560f, -200f, 200f, 560f })
            {
                var p = World.Pos(lx, R.top + 320);
                Quad(root, Tex.SoftDot, p, new Vector2(0.24f, 0.24f), Pal.Hex("#ffe2a0"), Order.BgDeco + 2, Mats.Unlit, "lampbulb");
                Quad(root, Tex.Glow, p, new Vector2(1.6f, 1.6f), Pal.Rgba(255, 200, 130, 0.35f), Order.BgDeco + 1, Mats.Additive, "lampglow");
                Rect(root, lx - 10, R.top + 332, lx + 10, R.top + 338, Pal.Hex("#6b5a92"), Order.BgDeco + 2, null, "lampbase");
                // 壁を照らす暖かい光の広がり（ゆらぎは GameBoot が色の濃さで動かす）
                lamps.Add(Quad(root, Tex.Glow, p, new Vector2(4.6f, 4.6f), Pal.Rgba(255, 190, 120, 0.16f), Order.BgDeco + 1, Mats.Additive, "lamp"));
            }

            // 足場：天井から鎖で吊った板
            foreach (var pl in BattleSim.Plats)
            {
                foreach (var cx in new[] { pl.X0 + 22, pl.X1 - 22 })
                    for (float y = R.top; y < pl.Y - 6; y += 14) Rect(root, cx - 1.5f, y, cx + 1.5f, y + 8, Pal.Rgba(205, 195, 235, 0.35f), Order.Plat - 2, null, "chain");
                Rect(root, pl.X0 + 4, pl.Y + 9, pl.X1 + 4, pl.Y + 14, Pal.Rgba(0, 0, 0, 0.25f), Order.Plat - 1, null, "platshadow");
                Rect(root, pl.X0, pl.Y, pl.X1, pl.Y + 9, Pal.Hex("#c98f55"), Order.Plat, null, "plat");
                Rect(root, pl.X0, pl.Y, pl.X1, pl.Y + 3, Pal.Hex("#f0c07e"), Order.Plat + 1, null, "plattop");
                for (int q = 1; q < 4; q++)
                {
                    float x = pl.X0 + (pl.X1 - pl.X0) * q / 4;
                    Rect(root, x, pl.Y + 3, x + 1.5f, pl.Y + 9, Pal.Rgba(90, 50, 20, 0.5f), Order.Plat + 1);
                }
            }

            // 床：木の板
            Rect(root, R.left - F, R.bottom, R.right + F, R.bottom + 80, Pal.Hex("#a8703f"), Order.Floor, null, "floor");
            Rect(root, R.left - F, R.bottom, R.right + F, R.bottom + 5, Pal.Hex("#e3ad6c"), Order.Floor + 1, null, "floortop");
            for (float x = R.left - F; x < R.right + F; x += 96) Rect(root, x, R.bottom + 5, x + 2, R.bottom + 80, Pal.Rgba(70, 40, 15, 0.45f), Order.Floor + 1);
            Rect(root, R.left - F, R.bottom + 18, R.right + F, R.bottom + 20, Pal.Rgba(70, 40, 15, 0.45f), Order.Floor + 1);
            // 出撃位置の目印（青・赤）
            Rect(root, -316, R.bottom, -284, R.bottom + 4, Pal.Hex("#5cc8ff"), Order.Floor + 2);
            Rect(root, 284, R.bottom, 316, R.bottom + 4, Pal.Hex("#ff5a7a"), Order.Floor + 2);
            // 部屋のふち（明るい紫の線）
            Rect(root, R.left, R.top - 4, R.right, R.top, Pal.Hex("#a995e6"), Order.BgDeco + 3);
            Rect(root, R.left - 4, R.top, R.left, R.bottom, Pal.Hex("#a995e6"), Order.BgDeco + 3);
            Rect(root, R.right, R.top, R.right + 4, R.bottom, Pal.Hex("#a995e6"), Order.BgDeco + 3);
            return lamps;
        }

        static Sprite WindowSprite()
        {
            var r = new Raster(-1, -1, 1, 1, 128);
            // 夜空：上が濃い紺、下が青
            r.Fill(Shapes.Ellipse(Vector2.zero, 0.95f, 0.95f, 0, 96), p => Color.Lerp(Pal.Hex("#0d1640"), Pal.Hex("#2a3c86"), Mathf.InverseLerp(-0.95f, 0.95f, p.y)));
            var rng = new System.Random(7);
            for (int i = 0; i < 18; i++)
            {
                var p = new Vector2((float)rng.NextDouble() * 1.6f - 0.8f, (float)rng.NextDouble() * 1.6f - 0.8f);
                if (p.magnitude < 0.85f) r.Fill(Shapes.Ellipse(p, 0.012f, 0.012f, 0, 8), Pal.Rgba(255, 255, 255, 0.85f));
            }
            // 三日月：明るい円から、ずらした暗い円を引く
            r.Fill(Shapes.Ellipse(new Vector2(0.28f, -0.18f), 0.28f, 0.28f, 0, 64), Pal.Hex("#fff4c8"));
            r.Fill(Shapes.Ellipse(new Vector2(0.4f, -0.27f), 0.25f, 0.25f, 0, 64), Pal.Hex("#16205a"));
            // 窓枠（十字と丸）
            r.Stroke(Shapes.Ellipse(Vector2.zero, 0.95f, 0.95f, 0, 96), Pal.Hex("#8d78c8"), 0.08f, true);
            r.Fill(Shapes.Rect(-0.95f, -0.025f, 0.95f, 0.025f), Pal.Hex("#8d78c8"));
            r.Fill(Shapes.Rect(-0.025f, -0.95f, 0.025f, 0.95f), Pal.Hex("#8d78c8"));
            return r.ToSprite("window", Vector2.zero, 128);
        }

        static Sprite BannerSprite(string hex)
        {
            var r = new Raster(-0.5f, -1.4f, 0.5f, 1.4f, 96);
            var c = Pal.Hex(hex);
            var l = new List<Vector2> { new Vector2(-0.45f, -1.4f), new Vector2(0.45f, -1.4f), new Vector2(0.45f, 1.35f), new Vector2(0, 0.95f), new Vector2(-0.45f, 1.35f) };
            r.Fill(l, p => Color.Lerp(c, Pal.Lighten(c, 0.25f), Mathf.InverseLerp(-1.4f, 1.35f, p.y)));
            r.Fill(new List<Vector2> { new Vector2(0, -0.6f), new Vector2(0.2f, -0.25f), new Vector2(0, 0.1f), new Vector2(-0.2f, -0.25f) }, Pal.Rgba(255, 255, 255, 0.55f));
            return r.ToSprite("banner", Vector2.zero, 96);
        }
    }
}
