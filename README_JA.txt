GeoFS Streetlights v9.0.0 - GeoFS 4.0 Beta
==========================================

■ 今回の変更

【発光・照明】
- 地表配光テクスチャを384x384へ高解像度化。道路灯の直下に強いホットスポットを置き、道路進行方向へ伸びる配光と左右への弱い散乱を重ねた非対称フォトメトリック分布に変更。
- GroundPrimitiveの照明マテリアルにemission成分を追加。夜間は地表の配光が周囲の太陽光に依存せず明るく見えるように調整。
- 灯具LEDのemissive強度を増加。
- 発光Billboard用Canvasを128pxから256pxへ高解像度化。広いhalo・内側aura・白色LED coreの3層を維持し、低高度では控えめ、高高度では芯を残して距離に応じて縮小。
- 高高度側の距離フェードを長くし、遠方の灯火が急に消える印象を抑制。
- 太陽高度による点灯カーブを調整。薄明時から点灯が立ち上がり、夜間は十分な光量を保つ。
- Cesium組み込みBloomは実際に光源があり、夜間かつscreenEffectsが許可されたときだけパラメータを変更。有効化していない間は元の値を保持し、アドオン終了時にも元へ戻す。
- HDR設定は変更しない。GeoFS全体の画質・描画設定を強制変更しない。

【カメラ操作修正】
- Freeカメラは一切変更しない。
- Free以外の回転対応カメラで、横方向のドラッグ入力を反転し、指を右へ動かすと視点も右へ、左へ動かすと左へ動くよう補正。
- Followのモバイル専用dragRotate経路も別途補正。通常のrotate経路だけを反転してFollowの特別なタッチ処理が残る状態を避ける。
- Followを含むFree以外のカメラで、2本指ピンチのFOV感度を1.55乗カーブへ変更。ズーム操作の反応を強化。
- FOVの段階ズーム（ホイール／標準ボタン経路）も標準ステップの1.45倍に調整。
- 垂直スワイプ、操縦スティック、機体操作、カメラ並進、Freeカメラの入力は変更しない。
- destroy()時に元のカメラ関数・イベントリスナー・Bloom設定を復元。

■ 対応環境
- GeoFS 4.0 Beta Runtime Kit / Cesium 1.136.0。
- Cesium Bloom APIがない場合はBillboardと地表配光のみで動作。
- カメラ修正はGeoFSのcontrols / camera APIが読み込まれた後に適用。未準備の場合は最大60秒間、1秒間隔で再試行。

■ 内容
- GeoFS_Streetlights.js
- Streetlight_JP_Local.glb
- Streetlight_JP_Arterial.glb
- Streetlight_JP_Wide.glb
- Streetlight_US_Local.glb
- Streetlight_US_Cobra.glb
- Streetlight_UK_Local.glb
- Streetlight_UK_Arterial.glb
- Streetlight_EU_Modern.glb
- Streetlight_Median_Double.glb
- Streetlight_Highmast.glb
- QA_REPORT.txt

GLB 10本はv8からバイナリ変更なし。既存ファイル名を維持。

■ インストール
1. GeoFSでLivingWorldを先に起動し、道路キャッシュを読み込む。
2. JSとGLB 10個を supermanone-boop/model の main ブランチ直下へ、同じファイル名でアップロード。
3. GeoFS上で次のブックマークレットを実行。

javascript:(()=>{fetch("https://raw.githubusercontent.com/supermanone-boop/model/refs/heads/main/GeoFS_Streetlights.js",{cache:"no-store"}).then(r=>{if(!r.ok)throw Error("HTTP "+r.status);return r.text()}).then(s=>(0,eval)(s)).catch(e=>alert("エラー: "+e.message))})()

■ 操作修正の確認
- コンソールで window.__GeoFSStreetlights.stats() を実行。
- cameraSwipeFix:true / cameraZoomBoost:true を確認。
- 画面をFree以外のカメラへ切り替え、左右スワイプとピンチズームを確認。
- Freeへ切り替えた際は元の操作のままであることを確認。
- アドオン解除は window.__GeoFSStreetlights.destroy()。

■ 道路データ・配置
LivingWorldのIndexedDB gftraffic2 / object store tiles を読み取る。道路クラス、中心線、車線数、oneway、way/node ID等から設置候補を推定。実設置灯の座標データではないため、位置・密度は道路形状からの推定。

■ LOD
- 3,000ft以上：支柱GLBと地表配光を除去し、3層発光Billboardを表示。
- 2,880ft以下：支柱モデルと地表配光を復帰。
- 2,880～3,000ft：現在のLODを維持して境界ちらつきを抑制。

■ 表現上の制約・未検証
Billboard・Bloom・GroundPrimitiveによる視覚表現であり、物理的な光輸送、建物や航空機への動的照射、実際の影、実測街灯位置の再現ではない。GeoFS実機での最終表示・端末GPU負荷・タッチ操作の体感はユーザー環境での確認が必要。
