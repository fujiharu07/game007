# ぷちはじき — Unity 試作

JS 版（リポジトリのルート）を Unity 6 に移したときの見た目と手触りを比べるための試作です。JS 版のファイルには手を入れていません。

- 遊ぶ（WebGL）: https://fujiharu07.github.io/game007/unity-web/
- CPU 同士の見本: https://fujiharu07.github.io/game007/unity-web/?auto=1
- 比較画像: [docs/screenshots/unity-compare.png](../docs/screenshots/unity-compare.png)

## 入っているもの

- キャラ 3 体（JS 版と同じ値・同じ技）
  - ホムラッチ（火）: ひのこパンチ（melee）／バーニングダッシュ（dash）
  - シズクル（水）: あわしずくショット（shot）／うずしおリング（ring）
  - ピカリオ（光）: きらめきビーム（beam）／プリズムスター（spread）
- 移動・2 段ジャンプ・すり抜け床・急降下・壁/天井/床での跳ね返り・ふっとび・無敵・先行入力・HP 5 クリスタル・勝敗
- 相性 ×1.2（水 → 火が得意。当たると「ADVANTAGE x1.2!」と出て、ログにも `adv=True` が出る）
- CPU（JS 版 battle-input.js の CPU を移植。seed つきで決定的）
- 1 対 1。選択画面で自分のキャラを選び、相手は残りの 2 体から順番に出る

## 操作（PC キーボード）

| 操作 | キー |
| --- | --- |
| 移動 | A / D（← → でも可） |
| ジャンプ（2 段） | W / Space（↑ でも可） |
| 降りる・急降下 | S（↓ でも可） |
| 通常攻撃 | J（押しっぱなしで連続） |
| スキル | E |
| 音を消す | M |

選択画面は A / D で選び、J / Space / Enter で決定します。

## URL の引数

| 引数 | 意味 |
| --- | --- |
| `?auto=1` | CPU 同士で戦い続ける |
| `?p=fire&c=water` | 左右のキャラを指定してすぐ始める（`fire` / `water` / `light`） |
| `?seed=7` | CPU の乱数 |
| `?mute=1` | 音を消す |
| `?gallery=1` | 選択画面で 3 体を同じ大きさで並べる（見比べ用） |
| `?debug=1` | 0.25 秒ごとに 2 体の位置を console に出す（自動テスト用） |

## しくみ

| ファイル | 中身 |
| --- | --- |
| `Assets/Puchi/Scripts/Sim/` | 対戦の計算（battle-sim.js の移植）。Unity に依存しない純粋な C#（`noEngineReferences`） |
| `Assets/Puchi/Scripts/Game/` | 描画・演出・入力・UI。シーンには `GameBoot` だけを置き、残りは実行時に作る |
| `Assets/Puchi/Scripts/Game/CharacterArt.cs` | JS 版 `drawCharacter` の形を C# で描き直し、パーツごとのスプライトを作る（外部の画像は使わない） |
| `Assets/Puchi/Scripts/Game/Sfx.cs` | 効果音を波形の計算で作る（音の素材は使わない） |
| `Assets/Puchi/Shaders/PuchiAdditive.shader` | 光る演出用の加算シェーダー |
| `Assets/Puchi/Editor/PuchiBuild.cs` | 材質・ポストエフェクト設定・シーンを作り、ビルドする |
| `Assets/Puchi/Tests/EditMode/` | 相性 ×1.2・決着・決定性のテスト |

演出：URP 2D（グローバルライト）、Bloom・ビネット、パーティクル（火の粉・しぶき・星・クリスタルの破片）、弾の尾（TrailRenderer）、ビーム（LineRenderer）、ヒットストップ、画面の揺れ、倒したときのスローモーションと寄り、伸び縮みのアニメーション、効果音。

## ビルドとテスト（batchmode）

```sh
UNITY=/Applications/Unity/Hub/Editor/6000.6.11f1/Unity.app/Contents/MacOS/Unity
# テスト（EditMode）
$UNITY -batchmode -nographics -projectPath unity -runTests -testPlatform EditMode -assemblyNames Puchi.Tests -testResults /tmp/puchi-tests.xml
# WebGL を ../unity-web へ
$UNITY -batchmode -nographics -quit -projectPath unity -executeMethod Puchi.EditorTools.PuchiBuild.WebGL -logFile -
# macOS アプリを unity/Builds/mac へ（git には入れない）
$UNITY -batchmode -nographics -quit -projectPath unity -executeMethod Puchi.EditorTools.PuchiBuild.Mac -logFile -
```

## 既知の制限

- 文字は英語です。日本語フォントを同梱していないためです（入れるなら Noto Sans JP などのサブセットが必要）。
- Light2D の**ポイントライト**は使っていません。WebGL で試したところ、ポイントライトの範囲だけ色の緑の成分が抜けて、赤紫に崩れました（グローバルライトだけの所は正しい色）。ランプ・技の光・キャラのまわりの光は、加算のグローと Bloom で描いています。
- 読み込み直後の最初のキー入力 1 回は拾われないことがあります（Input System が最初のキーで機器を用意するためと見ています）。
- 3 体チーム・35 体・オンライン対戦・スマホ操作は入っていません。
