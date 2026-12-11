// ぷちはじき Unity 試作 — CPU の判断（JS 版 battle-input.js の createCpuController の移植）
// 0.15〜0.3 秒ごとに「どう動くか」を決め直し、その間は同じ入力を出しつづける。
// 乱数は seed つきの xorshift32 にして、sim の決定性をこわさない。
using System;

namespace Puchi.Sim
{
    public sealed class CpuController
    {
        uint seed;
        readonly float aggression, skillChance;
        float thinkT, jumpCool;
        FrameInput plan;
        Plat? climbTo;
        bool apexJump;
        int hopDir;

        public CpuController(uint seed = 1, float aggression = 0.8f, float skillChance = 0.5f)
        {
            this.seed = seed == 0 ? 1 : seed;
            this.aggression = aggression;
            this.skillChance = skillChance;
        }

        float Rand()
        {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            return seed / 4294967296f;
        }

        static Plat? PlatUnder(Fighter me)
        {
            if (!me.Grounded) return null;
            foreach (var p in BattleSim.Plats) if (MathF.Abs(me.Y - p.Y) < 0.5f && me.X >= p.X0 && me.X <= p.X1) return p;
            return null;
        }

        static float PreferredDistance(BattleSim.Profile prof) =>
            prof.Close ? MathF.Max(26, (prof.Reach - BattleSim.BodyW) * 0.6f) : prof.Reach * 0.72f;

        void Think(BattleState s, int side, Fighter me, Fighter foe)
        {
            var R = BattleSim.Room;
            var ch = me.Def;
            float dx = foe.X - me.X, dy = foe.Y - me.Y; // dy 正なら相手が下
            float adx = MathF.Abs(dx);
            int toFoe = dx < 0 ? -1 : 1;
            var outp = new FrameInput();

            var prof = BattleSim.NormalProfile(ch);
            bool melee = prof.Close;
            float pref = PreferredDistance(prof);
            var foeProf = BattleSim.NormalProfile(foe.Def);
            if (!melee && !foeProf.Close && foeProf.Reach + 25 < prof.Reach * 0.95f) pref = MathF.Max(pref, foeProf.Reach + 25);
            float mx = 0;
            if (adx > pref + 20) mx = toFoe;
            else if (adx < pref - 30 && !melee)
            {
                int back = -toFoe;
                float room = back < 0 ? me.X - R.left : R.right - me.X;
                if (room > 70) mx = back;
            }

            if (me.Grounded)
            {
                climbTo = null;
                if (dy < -150)
                {
                    float best = float.MaxValue;
                    foreach (var p in BattleSim.Plats)
                    {
                        if (p.Y >= me.Y - 40 || p.Y < me.Y - 200) continue;
                        float d = MathF.Abs((p.X0 + p.X1) / 2 - foe.X);
                        if (d < best) { best = d; climbTo = p; }
                    }
                }
            }
            if (foe.Down) climbTo = null;
            bool canJump = jumpCool <= 0 && (me.Grounded || (me.Jumps > 0 && me.Vy > 0));
            hopDir = 0;
            if (climbTo.HasValue)
            {
                var p = climbTo.Value;
                float cx = (p.X0 + p.X1) / 2;
                mx = MathF.Abs(cx - me.X) > 20 ? (cx < me.X ? -1 : 1) : 0;
                hopDir = (int)mx;
                if (me.X > p.X0 - 50 && me.X < p.X1 + 50 && canJump)
                {
                    outp.Jump = true;
                    apexJump = me.Grounded;
                    jumpCool = 0.3f;
                }
            }
            else
            {
                if (dy < -60 && adx > 40) { mx = toFoe; hopDir = toFoe; }
                if (dy < -60 && adx < 200 && canJump)
                {
                    outp.Jump = true;
                    apexJump = me.Grounded;
                    jumpCool = 0.35f;
                }
                else if (dy > 40 && me.Grounded && me.Y < R.bottom && adx < 260) outp.Drop = true;
                else if (me.Grounded && Rand() < 0.04f && jumpCool <= 0)
                {
                    outp.Jump = true;
                    jumpCool = 0.5f;
                }
            }

            if (!me.Grounded && foe.Grounded && me.Y < foe.Y + 10 && BattleSim.GroundBelow(me.X, me.Y) > foe.Y + 1 && adx > 10) mx = toFoe;

            bool heightOk = dy < 0 ? -dy <= prof.Above : dy <= prof.Below;
            bool canHit = !foe.Down && heightOk && adx <= prof.Reach * (melee ? 1.05f : 0.95f);
            if (canHit && Rand() < aggression)
            {
                outp.Attack = true;
                if (me.Dir != toFoe) mx = toFoe * 0.3f;
            }

            if (me.SkillCd <= 0 && !foe.Down && Rand() < skillChance)
            {
                var p = ch.Skill.P;
                bool use = false;
                switch (ch.Skill.Type)
                {
                    case "dash": use = MathF.Abs(dy) < 30 && adx < p.Speed * p.Time * 0.9f; break;
                    case "ring": use = MathF.Sqrt(dx * dx + dy * dy) < p.Radius + 10; break;
                    case "spread": use = MathF.Abs(dy) < 120 && adx < p.Range * 0.8f; break;
                }
                if (use)
                {
                    outp.Skill = true;
                    if (me.Dir != toFoe && ch.Skill.Type != "ring") mx = toFoe * 0.3f;
                }
            }
            outp.MoveX = MathF.Max(-1, MathF.Min(1, mx));
            plan = outp;
        }

        public FrameInput Poll(BattleState s, int side, float dt)
        {
            var me = s.Sides[side].Fighter;
            var foe = BattleSim.OpponentOf(s, side);
            if (s.Phase != "fight" || me == null || foe == null)
            {
                thinkT = 0.3f;
                return default;
            }
            jumpCool = MathF.Max(0, jumpCool - dt);
            thinkT -= dt;
            if (thinkT <= 0)
            {
                thinkT = 0.15f + Rand() * 0.15f;
                Think(s, side, me, foe);
            }
            var o = plan;
            plan.Jump = false;
            plan.Skill = false;
            // 上へ移りたい向きの足場の端まで来たら跳ぶ（毎ティック見る）
            var plat = hopDir != 0 && jumpCool <= 0 && !o.Jump ? PlatUnder(me) : null;
            if (plat.HasValue && (hopDir < 0 ? me.X - plat.Value.X0 : plat.Value.X1 - me.X) < 14)
            {
                jumpCool = 0.3f;
                apexJump = true;
                o.Jump = true;
                return o;
            }
            // 登るジャンプの頂点で 2 段目
            if (apexJump && !o.Jump)
            {
                if (me.Grounded) apexJump = false;
                else if (me.Vy > -40 && me.Jumps > 0 && me.StunT <= 0)
                {
                    apexJump = false;
                    o.Jump = true;
                }
            }
            return o;
        }
    }
}
