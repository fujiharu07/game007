// ぷちはじき Unity 試作 — キャラの定義と属性の相性
// 値は JS 版の characters/fire.js・water.js・light.js と同じ（比べやすいように 1 つも変えていない）。
using System;
using System.Collections.Generic;

namespace Puchi.Sim
{
    public enum Element { Fire, Water, Wood, Light, Dark }

    public sealed class Stats
    {
        public float MoveSpeed, Attack, AttackRange, AttackInterval, SkillPower, SkillCooldown;
    }

    // 技の値。JS 版の params のうち、この試作で使う 3 体ぶんの項目だけを持つ
    public sealed class MoveParams
    {
        public float Startup = -1, Recover = -1, Kb, Angle;
        public float Speed, Radius, Width, Time, Count, Spread, Range;
    }

    public sealed class Move
    {
        public string Name;
        public string Type; // 通常攻撃: melee / shot / beam、スキル: dash / ring / spread
        public MoveParams P;
    }

    public sealed class CharacterDef
    {
        public string Id, Name, NameEn;
        public Element Element;
        public string Color, Accent; // "#rrggbb"
        public Move Normal, Skill;
        public Stats Stats;
    }

    public static class Characters
    {
        public const int CrystalCount = 5;

        // 属性の相性：攻める側の属性 → 得意な（ダメージが AdvantageMult 倍になる）相手の属性
        public static readonly Dictionary<Element, Element[]> Advantage = new Dictionary<Element, Element[]>
        {
            { Element.Fire, new[] { Element.Wood } },
            { Element.Water, new[] { Element.Fire } },
            { Element.Wood, new[] { Element.Water } },
            { Element.Light, new[] { Element.Dark } },
            { Element.Dark, new[] { Element.Light } },
        };
        public const float AdvantageMult = 1.2f;

        public static bool IsAdvantage(Element atk, Element def) =>
            Advantage.TryGetValue(atk, out var list) && Array.IndexOf(list, def) >= 0;

        public static float AffinityMultiplier(Element atk, Element def) => IsAdvantage(atk, def) ? AdvantageMult : 1f;

        public static readonly CharacterDef[] All =
        {
            new CharacterDef
            {
                Id = "fire", Name = "ホムラッチ", NameEn = "HOMURATCHI", Element = Element.Fire,
                Color = "#ff8a4c", Accent = "#d9481f",
                Normal = new Move { Name = "ひのこパンチ", Type = "melee", P = new MoveParams { Startup = 0.05f, Recover = 0.13f, Kb = 230, Angle = 35 } },
                Skill = new Move { Name = "バーニングダッシュ", Type = "dash", P = new MoveParams { Speed = 640, Time = 0.34f, Kb = 560, Angle = 32 } },
                Stats = new Stats { MoveSpeed = 155, Attack = 33, AttackRange = 46, AttackInterval = 0.55f, SkillPower = 89, SkillCooldown = 7 },
            },
            new CharacterDef
            {
                Id = "water", Name = "シズクル", NameEn = "SHIZUKURU", Element = Element.Water,
                Color = "#5cc3ff", Accent = "#1f78c4",
                Normal = new Move { Name = "あわしずくショット", Type = "shot", P = new MoveParams { Speed = 380, Radius = 9, Kb = 150, Angle = 20 } },
                Skill = new Move { Name = "うずしおリング", Type = "ring", P = new MoveParams { Radius = 115, Kb = 520, Angle = 55 } },
                Stats = new Stats { MoveSpeed = 140, Attack = 29, AttackRange = 220, AttackInterval = 0.75f, SkillPower = 97, SkillCooldown = 8 },
            },
            new CharacterDef
            {
                Id = "light", Name = "ピカリオ", NameEn = "PIKARIO", Element = Element.Light,
                Color = "#ffe066", Accent = "#d9a400",
                Normal = new Move { Name = "きらめきビーム", Type = "beam", P = new MoveParams { Startup = 0.03f, Width = 6, Kb = 120, Angle = 15 } },
                Skill = new Move { Name = "プリズムスター", Type = "spread", P = new MoveParams { Count = 3, Spread = 0.42f, Speed = 430, Range = 330, Radius = 12, Kb = 330, Angle = 35 } },
                Stats = new Stats { MoveSpeed = 160, Attack = 25, AttackRange = 140, AttackInterval = 0.55f, SkillPower = 108, SkillCooldown = 8 },
            },
        };

        public static CharacterDef Find(string id)
        {
            foreach (var c in All) if (c.Id == id) return c;
            throw new ArgumentException("unknown character: " + id);
        }
    }
}
