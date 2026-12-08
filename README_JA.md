# JetJet Citation Longitude — GeoFS Aircraft Package v5.0

このパッケージは、ユーザー提供の `jetjet.glb` を直接解析して作成したGeoFS用機体定義・アニメーション制御一式です。汎用テンプレートの名前を変更したものではありません。

## ファイル

- `jetjet.glb` — 元の機体モデル（変更せず同梱）
- `aircraft.json` — GeoFS aircraft definition。1要素配列形式
- `jetjet_geofs_controller.js` — addParts経由の機体ロード、208クリップ制御、物理連動、コックピット操作UI
- `jetjet_animations.json` — GLB内208クリップの名前・対象ノード・チャンネル・duration
- `jetjet_nodes.json` / `jetjet_nodes.csv` — 721ノードの階層・座標・メッシュ対応レポート
- `jetjet_control_map.json` — 実ノード名とGeoFS制御の対応表
- `jetjet_physics.json` — 実測値・メーカー公表値・推定値・未検証項目の provenance
- `bookmarklet.txt` — ホストしたフォルダからメインJSを呼ぶブックマークレット
- `tests/` — 静的検査スクリプト

## 導入

1. このフォルダ内の全ファイルを、同じフォルダ階層を保ったままHTTPSの静的ホストへ置く。
2. 各ファイルが直接URLで取得でき、JSON/GLB/JSへのクロスオリジンアクセスが許可されていることを確認する。
3. `bookmarklet.txt` のコードをブックマークURLに登録する。表示される入力欄には、`jetjet.glb` と `aircraft.json` が置かれたフォルダURLを末尾 `/` 付きで入力する。
4. GeoFSでワールド読み込み後にブックマークレットを実行し、画面右上の `JETJET v5` を押す。
5. 読み込み後は `window.JETJET_CITATION_LONGITUDE.status()` で状態を確認する。停止・復元は `window.JETJET_CITATION_LONGITUDE.stop()`。

`jetjet_geofs_controller.js` は `aircraft.json` を1要素配列として読み込み、GeoFSの機体 `init` を通して `addParts` にモデルと物理パーツを登録します。JSONだけを直接貼り付ける方式ではありません。

## 実モデルから取得した情報

- GLB 2.0、49,555,624 bytes
- 721 nodes / 554 meshes / 208 animations / 0 skins
- モデル座標の外接寸法：約22.522 m × 21.045 m × 6.126 m
- 実際の操縦・機構ノード：`CenterWheel`, `LeftWheel`, `RightWheel`, `LeftFlaps1/2`, `RightFlaps1/2`, 左右 `Spoiler1/2/3`, `Prop1/2`, `PILOT_0` など
- 脚アニメーションは `GEAR_Center`, `GEAR_Left`, `GEAR_Right` の3本を個別制御し、全車輪を同じGeoFSギア位置に追従させる
- スポイラー物理点6、フラップ物理点4、左右エンジン2、車輪接触部3、胴体接触点5

## 制御

- スロットル：GeoFS throttle → 左右コックピットレバー。エンジン回転はN1/RPMが取得できる場合はそちらを使用し、未取得時のみスロットル平滑値を視覚用に使う。
- 操縦桿、エルロン、エレベーター、ラダー、ペダル：GeoFS pitch/roll/yaw
- ギア：GeoFS gear positionに3本の格納クリップを同期。車輪回転は接地中のrolling speedと実測タイヤ半径から計算。
- フラップ：GeoFSの `controls.flaps.positionTarget` と `setPartAnimationDelta(controls.flaps)` を使用。4枚の見た目と4つの空力係数点を連動。
- スポイラー：GeoFS `controls.airbrakes.position` を使用。6枚の見た目と6つの係数型AirfoilPartを連動。係数はGeoFSの機体力計算に反映される設計。
- クリックできるコックピットのボタン／スイッチは名前と実アニメーションクリップから対応付け。GeoFSのネイティブ機能があるスイッチはその操作を呼び、独自システムがないスイッチはモデルのアニメーションだけを動かす。
- 全208アニメーションはUIから検索・個別再生・手動オーバーライド可能。手動指定したクリップは自動連動で上書きしない。
- Cockpit / FollowCam / ChaseCamは利用可能なGeoFSネイティブカメラモードを呼ぶ。グローバルFOV・frustum・マウス視点操作は書き換えない。

## 値の区分

### モデル実測

ノード位置、ノード階層、タイヤ半径、操縦席カメラ位置、コントロールサーフェスの位置、胴体下部5接触サンプル、モデル外接寸法。

### メーカー公表値として参照

機体の全長・翼幅・翼面積・MTOW/MLW・基本運航重量・エンジン型式と定格推力などは `jetjet_physics.json` の `manufacturer_data` に記録。

### シミュレーション開始値・推定値

質量15,000 kg、重心[-2.70, 0, 0.40]、尾翼面積、空力係数、stall/VFE/gear speed schedule、サスペンション硬さ、フラップ角・移動時間はチューニング用の初期推定値。認証済みAFM/POH値として扱わない。

`minimumSpeed: 170` はGeoFSの定義どおり「空中スタート時の初期速度 kt」であり、失速速度ではない。

## カメラ

`aircraft.json` の `cameras.cockpit` は実測 `PILOT_0` 座標、`cameras.follow` はGeoFSの追従距離18を指定。ChaseCamはGeoFSに存在するネイティブモードが取得できる場合に選択する。UIはカメラモードを切り替えるだけで、FOV/視界/マウス入力処理を横取りしない。

## 検査と未実施テスト

このパッケージの静的検査では、GLBヘッダー・総バイト長・JSONチャンク、ノード参照、アニメーション対象ノード、パーツ参照、3輪・5胴体接触点、4フラップ空力点、6スポイラー空力点、JSON構造、JS構文、ZIP整合性を検査する。

GeoFS実機での飛行テストは、この実行環境から接続できないため未実施。特に以下は実機で最終調整が必要。

- rootの軸向きとモデル表示位置
- 車輪接地高・サスペンションの沈み込み・滑走中のブレーキ挙動
- 推力軸の向き、エンジン推力スケーリング、上昇率・最高速
- フラップ／スポイラー係数の強さと左右モーメント
- クリックピッキングが対象のGeoFS/Cesiumビルドで取得できるか
- `camera.modes` にChaseCamが提供されているか

以上の未確認項目を「実機テスト合格」とは記載していません。
