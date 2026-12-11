// ぷちはじき Unity 試作 — キャラの絵（JS 版 characters.js の drawCharacter を C# で描き直したもの）
// 1 体を「背面パーツ・足・体・顔・前面の動くパーツ」に分けた複数のスプライトにして、
// Unity 側で個別に動かす（体の伸び縮み、炎のゆれ、後光の回転、顔を向きへ寄せる、など）。
// 座標は体の半径 r = 1 の単位、足元の中心が (0, 0)、y は下向き（JS 版と同じ）。
using System.Collections.Generic;
using Puchi.Sim;
using UnityEngine;

namespace Puchi.Game
{
    public sealed class CharacterSprites
    {
        public Sprite Back, BackSpin, Feet, Body, Face, Bubble, Silhouette, Portrait;
        public float BodyCenterY; // 体の中心の高さ（ワールド単位、足元から上へ正）
    }

    public static class CharacterArt
    {
        public const float CharSize = 46; // JS 版 battle.js の CHAR_SIZE（論理 px）
        const float TexPerR = 72; // テクスチャの解像度：r 1 単位あたりのピクセル数
        const float X0 = -1.7f, X1 = 1.7f, Y0 = -2.5f, Y1 = 0.25f;
        public static float Ppu => TexPerR / (CharSize / 2 * World.PxToUnit);
        const float Cy = -0.95f; // 体の中心（JS 版：cy = y - r * 0.95）

        static readonly Dictionary<string, CharacterSprites> cache = new Dictionary<string, CharacterSprites>();

        public static CharacterSprites Get(CharacterDef ch)
        {
            if (cache.TryGetValue(ch.Id, out var s)) return s;
            s = Build(ch);
            cache[ch.Id] = s;
            return s;
        }

        static Raster New() => new Raster(X0, Y0, X1, Y1, TexPerR);

        static CharacterSprites Build(CharacterDef ch)
        {
            var color = Pal.Hex(ch.Color);
            var accent = Pal.Hex(ch.Accent);
            var pivot = Vector2.zero;
            var bodyPivot = new Vector2(0, Cy);
            var s = new CharacterSprites { BodyCenterY = -Cy * CharSize / 2 * World.PxToUnit };

            // 全部を重ねた絵（ポートレートと、白く光らせるシルエットに使う）
            Raster all = New();

            // 背面パーツ
            var back = New();
            var spin = New();
            DrawBack(ch, back, spin);
            DrawBack(ch, all, all);
            s.Back = back.ToSprite(ch.Id + "_back", pivot, Ppu);
            s.BackSpin = spin.ToSprite(ch.Id + "_spin", bodyPivot, Ppu);

            var feet = New();
            DrawFeet(feet, accent);
            DrawFeet(all, accent);
            s.Feet = feet.ToSprite(ch.Id + "_feet", pivot, Ppu);

            var body = New();
            DrawBody(ch, body, color, accent);
            DrawBody(ch, all, color, accent);
            s.Body = body.ToSprite(ch.Id + "_body", bodyPivot, Ppu);

            var face = New();
            DrawFace(ch, face, 0);
            DrawFace(ch, all, 0);
            s.Face = face.ToSprite(ch.Id + "_face", bodyPivot, Ppu);

            if (ch.Id == "water")
            {
                var bub = new Raster(-0.2f, -0.2f, 0.2f, 0.2f, TexPerR);
                bub.Stroke(Shapes.Ellipse(Vector2.zero, 0.1f, 0.1f, 0, 24), Pal.Rgba(255, 255, 255, 0.8f), 0.045f, true);
                s.Bubble = bub.ToSprite(ch.Id + "_bubble", Vector2.zero, Ppu);
            }

            s.Portrait = all.ToSprite(ch.Id + "_portrait", pivot, Ppu);
            all.Silhouette(Color.white);
            s.Silhouette = all.ToSprite(ch.Id + "_white", bodyPivot, Ppu);
            return s;
        }

        static List<Vector2> BodyPath(CharacterDef ch)
        {
            if (ch.Id == "water")
            {
                // しずく形：上がとがる（JS 版 BODIES.drop）
                var l = new List<Vector2> { new Vector2(0, -1.15f) };
                Shapes.Cubic(l, new Vector2(0, -1.15f), new Vector2(0.35f, -0.6f), new Vector2(0.95f, -0.1f), new Vector2(0.9f, 0.3f));
                Shapes.Cubic(l, new Vector2(0.9f, 0.3f), new Vector2(0.85f, 0.85f), new Vector2(-0.85f, 0.85f), new Vector2(-0.9f, 0.3f));
                Shapes.Cubic(l, new Vector2(-0.9f, 0.3f), new Vector2(-0.95f, -0.1f), new Vector2(-0.35f, -0.6f), new Vector2(0, -1.15f));
                l.RemoveAt(l.Count - 1);
                for (int i = 0; i < l.Count; i++) l[i] += new Vector2(0, Cy);
                return l;
            }
            return Shapes.Ellipse(new Vector2(0, Cy), 0.92f, 0.86f, 0, 72);
        }

        static void DrawBack(CharacterDef ch, Raster still, Raster spin)
        {
            if (ch.Id == "fire")
            {
                // 頭のてっぺんでゆらめく 3 つの炎
                FlameGrad(still, 0, Cy - 0.55f, 0.55f, 0.75f, "#ffd34d", "#ff5a1f");
                FlameGrad(still, -0.35f, Cy - 0.5f, 0.3f, 0.45f, "#ffe08a", "#ff7a2f");
                FlameGrad(still, 0.38f, Cy - 0.5f, 0.28f, 0.4f, "#ffe08a", "#ff7a2f");
            }
            else if (ch.Id == "light")
            {
                // 背中の後光（光の線 8 本）。回すので別のスプライトにする
                for (int i = 0; i < 8; i++)
                {
                    float a = i / 8f * Mathf.PI * 2;
                    var p0 = new Vector2(Mathf.Cos(a) * 1.0f, Cy + Mathf.Sin(a) * 0.95f);
                    var p1 = new Vector2(Mathf.Cos(a) * 1.25f, Cy + Mathf.Sin(a) * 1.2f);
                    spin.Stroke(new List<Vector2> { p0, p1 }, Pal.Rgba(255, 236, 140, 0.8f), 0.08f);
                }
            }
        }

        static void FlameGrad(Raster r, float x, float baseY, float w, float h, string inner, string outer)
        {
            Color ci = Pal.Hex(inner), co = Pal.Hex(outer);
            r.Fill(Shapes.Flame(x, baseY, w, h), p => Color.Lerp(ci, co, Mathf.InverseLerp(baseY - h, baseY, p.y)));
        }

        static void DrawFeet(Raster r, Color accent)
        {
            foreach (var dx in new[] { -0.38f, 0.38f })
                r.Fill(Shapes.Ellipse(new Vector2(dx, -0.12f), 0.22f, 0.13f), accent);
        }

        static void DrawBody(CharacterDef ch, Raster r, Color color, Color accent)
        {
            // 体：上を明るく下を暗くする縦のグラデーション（JS 版と同じ 3 色）
            var top = Pal.Lighten(color, 0.35f);
            System.Func<Vector2, Color> grad = p =>
            {
                float t = Mathf.InverseLerp(Cy - 1, Cy + 1, p.y);
                return t < 0.55f ? Color.Lerp(top, color, t / 0.55f) : Color.Lerp(color, accent, (t - 0.55f) / 0.45f);
            };
            r.FillStroked(BodyPath(ch), grad, Pal.Darken(accent, 0.25f), 0.07f);
            // 頭の上のつや
            r.Fill(Shapes.Ellipse(new Vector2(-0.3f, Cy - 0.5f), 0.22f, 0.12f, -0.5f), Pal.Rgba(255, 255, 255, 0.45f));

            if (ch.Id == "fire")
            {
                // おでこの小さな火の模様
                var l = new List<Vector2> { new Vector2(0, Cy - 0.55f) };
                Shapes.Quad(l, new Vector2(0, Cy - 0.55f), new Vector2(0.12f, Cy - 0.35f), new Vector2(0, Cy - 0.28f));
                Shapes.Quad(l, new Vector2(0, Cy - 0.28f), new Vector2(-0.12f, Cy - 0.35f), new Vector2(0, Cy - 0.55f));
                r.Fill(l, Pal.Rgba(255, 240, 180, 0.85f));
            }
            else if (ch.Id == "water")
            {
                // 頭の横のひれ
                foreach (var s in new[] { -1f, 1f })
                    r.Fill(Shapes.Ellipse(new Vector2(s * 0.92f, Cy + 0.05f), 0.14f, 0.28f, s * 0.5f), Pal.Rgba(255, 255, 255, 0.75f));
            }
            else if (ch.Id == "light")
            {
                // 頭の上の星かざりと、ほっぺのきらきら
                var st = Shapes.Star(new Vector2(0, Cy - 1.05f), 0.36f, 0.15f);
                r.FillStroked(st, _ => Pal.Hex("#fff6c2"), Pal.Hex("#e0a800"), 0.036f);
                r.Fill(Shapes.Star(new Vector2(0.72f, Cy - 0.35f), 0.13f, 0.05f), Color.white);
            }
        }

        static void DrawFace(CharacterDef ch, Raster r, float look)
        {
            float x = look * 0.22f, y = Cy + 0.12f;
            var ink = Pal.Hex("#26222e");
            const float eyeDx = 0.3f, eyeR = 0.13f;
            foreach (var s in new[] { -1f, 1f })
            {
                float ex = x + s * eyeDx;
                r.Fill(Shapes.Ellipse(new Vector2(ex, y), eyeR, eyeR * 1.2f), ink);
                r.Fill(Shapes.Ellipse(new Vector2(ex - eyeR * 0.35f, y - eyeR * 0.45f), eyeR * 0.4f, eyeR * 0.4f), Color.white);
            }
            // ほっぺ
            foreach (var s in new[] { -1f, 1f })
                r.Fill(Shapes.Ellipse(new Vector2(x + s * 0.52f, y + 0.2f), 0.13f, 0.08f), Pal.Rgba(255, 120, 140, 0.35f));
            if (ch.Id == "fire")
            {
                // 元気な開いた口
                var l = Shapes.Arc(new Vector2(x, y + 0.2f), 0.12f, 0, Mathf.PI);
                r.Fill(l, Pal.Hex("#7a1f12"));
            }
            else
            {
                r.Stroke(Shapes.Arc(new Vector2(x, y + 0.14f), 0.1f, 0.15f * Mathf.PI, 0.85f * Mathf.PI, 12), ink, 0.05f);
            }
        }
    }
}
