# OpenGeoWorld Mega Add-on 1.3.1（model直下アップロード版）

このパッケージは**フォルダを作らず**、GitHubリポジトリ `supermanone-boop/model` の一番上（root）へ全ファイルを直接アップロードする構成です。

## アップロード先

- リポジトリ: https://github.com/supermanone-boop/model
- ブランチ: `main`
- 配置先: リポジトリ直下。サブフォルダは作成しません。

ZIPを展開すると出てくるファイルを、すべてリポジトリのトップ画面から `Add file` → `Upload files` でまとめてアップロードしてコミットしてください。ZIPファイルそのものだけを置くのではなく、展開した各ファイルをアップロードします。

## ファイル一覧（すべてリポジトリ直下）

- `OpenGeoWorld-Mega-Addon.user.js` — 起動・更新用Userscript
- `OGW-Mega-data.js` — 建物・標高・画像・地物取得
- `OGW-Mega-mesh.js` — 3Dメッシュ生成
- `OGW-Mega-facades.js` — 外壁・材質・色分布・汚れ表現
- `OGW-Mega-vectortiles.js` — 広域ベクタータイル取得
- `OGW-Mega-export.js` — エクスポート処理
- `OpenGeoWorld-Mega-Addon-README-ja.md` — この説明書
- `OpenGeoWorld-Mega-Addon-INSTALL.txt` — インストール手順
- `OpenGeoWorld-Mega-Addon-CHANGELOG.txt` — 更新履歴
- `OpenGeoWorld-Mega-Addon-LICENSE.txt` — ライセンス

## 起動方法

1. 上記のファイルを `model` のrootへアップロードします。
2. ブラウザにTampermonkeyを入れます。
3. 次のRaw URLを開き、UserscriptをTampermonkeyへインストールします。

   `https://raw.githubusercontent.com/supermanone-boop/model/main/OpenGeoWorld-Mega-Addon.user.js`

4. OpenGeoWorldを開き直します。更新時は同じUserscriptがroot上のランタイムファイルを読み込みます。

**重要:** GitHubへのファイルアップロードだけで、任意のWebサイトへコードを自動注入することはブラウザの仕様上できません。初回のUserscript登録は必要です。以後はTampermonkeyがOpenGeoWorldページで起動します。

## 主な機能

- 円形範囲の最大半径200 km
- 地図上で頂点を指定する多角形範囲選択
- 広域LODと中心部詳細LODを分けたベクタータイル取得
- 日本の国土地理院オルソ画像等を使う高解像度画像取得
- 指定された11カテゴリの外壁色分布（合計99.9%は100%へ正規化）
- ツートーン外壁と確率的な汚れ表現
- 外壁のPBRディテール
- OpenGeoWorld画面内での生成・プレビュー・出力連携

## 技術上の注意

これはOpenGeoWorldの既存ページにUserscriptとして拡張処理を注入する方式です。OpenGeoWorld本体の `src/` を書き換えたり、別フォルダを作成したりする必要はありません。一方、OpenGeoWorld本体が公開しているモジュール（`geo.js`、`nature.js`、`roofs.js`、`roads.js`、`basemap.js`、`version.js` 等）およびThree.jsの読み込み環境を利用します。

200 kmは選択範囲上限です。200 km全域を中心部と同じ密度・解像度で生成する意味ではありません。外周の建物密度は配信元のベクタータイルのズーム・収録状況に依存し、端末メモリと通信量を抑えるためLODを使います。

構文チェックは実施していますが、OpenGeoWorldの実ページ上でのブラウザ統合テストは未実施です。外壁の汚れや細かなPBR凹凸は実測データではなくプロシージャル表現です。
