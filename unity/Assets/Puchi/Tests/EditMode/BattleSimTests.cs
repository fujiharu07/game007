// ぷちはじき Unity 試作 — sim のテスト（相性 ×1.2・決着・決定性）
using System.Linq;
using NUnit.Framework;
using Puchi.Sim;
using UnityEngine;

namespace Puchi.Tests
{
    public class BattleSimTests
    {
        static BattleState Fight(string left, string right)
        {
            var s = BattleSim.Create(new[] { new[] { left }, new[] { right } });
            s.Phase = "fight";
            return s;
        }

        static FrameInput[] Idle => new FrameInput[2];

        [Test]
        public void 相性の表はJS版と同じ()
        {
            Assert.AreEqual(1.2f, Characters.AffinityMultiplier(Element.Water, Element.Fire));
            Assert.AreEqual(1.2f, Characters.AffinityMultiplier(Element.Fire, Element.Wood));
            Assert.AreEqual(1.2f, Characters.AffinityMultiplier(Element.Light, Element.Dark));
            Assert.AreEqual(1f, Characters.AffinityMultiplier(Element.Fire, Element.Water));
            Assert.AreEqual(1f, Characters.AffinityMultiplier(Element.Light, Element.Fire));
            Assert.AreEqual(1f, Characters.AffinityMultiplier(Element.Water, Element.Light));
        }

        // シズクル（水）の弾がホムラッチ（火）に当たると 29 × 1.2 = 34.8
        [Test]
        public void 水の弾は火に1_2倍で当たる()
        {
            var s = Fight("water", "fire");
            s.Sides[0].Fighter.X = -100;
            s.Sides[1].Fighter.X = 0;
            SimEvent hit = null;
            for (int i = 0; i < 120 && hit == null; i++)
            {
                BattleSim.Step(s, new[] { new FrameInput { Attack = i == 0 }, default });
                hit = BattleSim.DrainEvents(s).FirstOrDefault(e => e.Type == "hit");
            }
            Assert.NotNull(hit, "弾が当たらなかった");
            Debug.Log($"[Puchi][test] water→fire shot: base={hit.BaseDmg} dmg={hit.Dmg} adv={hit.Adv} hp={s.Sides[1].Members[0].Hp}");
            Assert.AreEqual(29f, hit.BaseDmg, 1e-4);
            Assert.AreEqual(34.8f, hit.Dmg, 1e-4);
            Assert.IsTrue(hit.Adv);
            Assert.AreEqual(500f - 34.8f, s.Sides[1].Members[0].Hp, 1e-3);
        }

        // 逆向き（火 → 水）は得意ではないので 1 倍：ひのこパンチは 33 のまま
        [Test]
        public void 火のパンチは水に等倍で当たる()
        {
            var s = Fight("fire", "water");
            s.Sides[0].Fighter.X = -30;
            s.Sides[1].Fighter.X = 20;
            SimEvent hit = null;
            for (int i = 0; i < 30 && hit == null; i++)
            {
                BattleSim.Step(s, new[] { new FrameInput { Attack = i == 0 }, default });
                hit = BattleSim.DrainEvents(s).FirstOrDefault(e => e.Type == "hit");
            }
            Assert.NotNull(hit);
            Debug.Log($"[Puchi][test] fire→water punch: base={hit.BaseDmg} dmg={hit.Dmg} adv={hit.Adv}");
            Assert.AreEqual(33f, hit.Dmg, 1e-4);
            Assert.IsFalse(hit.Adv);
        }

        // 光 → 火も等倍（ビーム 25）
        [Test]
        public void 光のビームは火に等倍で当たる()
        {
            var s = Fight("light", "fire");
            s.Sides[0].Fighter.X = -100;
            s.Sides[1].Fighter.X = 0;
            SimEvent hit = null;
            for (int i = 0; i < 30 && hit == null; i++)
            {
                BattleSim.Step(s, new[] { new FrameInput { Attack = i == 0 }, default });
                hit = BattleSim.DrainEvents(s).FirstOrDefault(e => e.Type == "hit");
            }
            Assert.NotNull(hit);
            Assert.AreEqual(25f, hit.Dmg, 1e-4);
            Assert.IsFalse(hit.Adv);
        }

        static BattleState RunCpu(string a, string b, uint seedA, uint seedB, out int ticks)
        {
            var s = BattleSim.Create(new[] { new[] { a }, new[] { b } });
            var ca = new CpuController(seedA);
            var cb = new CpuController(seedB);
            ticks = 0;
            while (!s.Over && ticks < 60 * 300)
            {
                var inputs = new[] { ca.Poll(s, 0, BattleSim.Tick), cb.Poll(s, 1, BattleSim.Tick) };
                BattleSim.Step(s, inputs);
                BattleSim.DrainEvents(s);
                ticks++;
            }
            return s;
        }

        [Test]
        public void CPU同士の試合は決着がつく()
        {
            var ids = new[] { "fire", "water", "light" };
            foreach (var a in ids)
            foreach (var b in ids)
            {
                if (a == b) continue;
                var s = RunCpu(a, b, 7, 11, out var ticks);
                Debug.Log($"[Puchi][test] {a} vs {b}: winner={(s.Winner.HasValue ? s.Winner.Value.ToString() : "draw")} time={ticks / 60f:F1}s");
                Assert.IsTrue(s.Over, $"{a} vs {b} が 300 秒で終わらない");
            }
        }

        [Test]
        public void 同じseedなら同じ結果になる()
        {
            var s1 = RunCpu("water", "fire", 3, 5, out var t1);
            var s2 = RunCpu("water", "fire", 3, 5, out var t2);
            Assert.AreEqual(t1, t2);
            Assert.AreEqual(s1.Winner, s2.Winner);
        }
    }
}
