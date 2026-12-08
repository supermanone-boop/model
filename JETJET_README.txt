JETJET GeoFS — ROOT UPLOAD BUILD 5.1.0
=====================================

IMPORTANT: 全ファイルをGitHubリポジトリの「直下（root）」へアップロードしてください。
サブフォルダは作りません。ZIPを開いたときも全ファイルが最上位に並びます。

アップロードする実行ファイル:
- jetjet_geofs_controller.js
- aircraft.json
- jetjet_animations.json
- jetjet_physics.json
- jetjet_nodes.json
- jetjet_control_map.json
- jetjet.glb

使い方:
1. 上記ファイルを supermanone-boop/geofs-more-aircraft- の main ブランチ直下へ追加。
2. このZIP内の jetjet_bookmarklet.txt を開き、1行全体をブックマークのURLへ貼り付ける。
3. GeoFSで機体・ワールドを読み込んでからブックマークを1回押す。
4. コントローラーは自動起動。追加の開始ボタン、prompt、alertは出しません。

読み込み先:
https://raw.githubusercontent.com/supermanone-boop/geofs-more-aircraft-/main/

JSはこのrootから5つのJSONとjetjet.glbを直接取得します。
GLBを含む全ファイルが同じ階層にあることが前提です。
既存のREADME.md / main.js / bookmarklet.js は上書きしません。

失敗時:
ポップアップは出しません。右上の小さいステータス表示とブラウザConsoleに理由を出します。

停止:
window.JETJET_CITATION_LONGITUDE.stop()
状態:
window.JETJET_CITATION_LONGITUDE.status()

注意:
このZIPはGitHubへ自動アップロードしません。ファイルをリポジトリ直下へ追加してください。
GeoFS実機での飛行試験は未実施です。
