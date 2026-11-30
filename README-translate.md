# A55-TR: 自動翻訳レイヤー

韓国語ノート（public/home）が画面に入ったら、本文と CW を日本語訳に差し替える。ノートごとに「原文を表示」で元に戻せる。

- `a55-translate.js`: プロバイダ（OpenAI 互換）、Postgres キャッシュ、1日上限、同時呼び出しの集約、ブレーカー
- `patch-translate.mjs`: ビルド済み JS の書き換え（形が合わなければ失敗）
- `Dockerfile.tr`: `2026.10.1-a55v11` の上に重ねる
- `test-translate.mjs`: オフラインのテスト（`node test-translate.mjs <パッチ済みの RXN3 チャンク>`）
- `example/translate.sql`: キャッシュ用テーブル（初回呼び出しで自動作成もされる）
- `example/compose.translate.diff`: compose の変更案（未適用）

環境変数: `TRANSLATE_API_URL`、`TRANSLATE_API_KEY`（.env から）、`TRANSLATE_MODEL`、`TRANSLATE_DAILY_REQ`(2000)、`TRANSLATE_DAILY_CHARS`(300000)、`TRANSLATE_MAX_CHARS`(3000)、`TRANSLATE_TIMEOUT_MS`(20000)、`TRANSLATE_USER_AGENT`。
URL かキーが空なら、翻訳は無効になる（`translatorAvailable` は false）。

ビルド: `docker build -f Dockerfile.tr -t misskey/misskey:2026.10.1-a55v12-tr .`

使用量の確認: `select * from a55_translate_usage order by day desc limit 7;`

注意:

- followers / specified のノートは、手動翻訳もできない。
- 対象は MkNote と MkNoteDetailed だけ。リプライツリー（MkNoteSub）と引用の中身は、自動翻訳の対象外。
- `/vite/*.js` はファイル名が変わらないまま、immutable で30日キャッシュされる。反映には各端末で Ctrl+Shift+R が必要。

## デプロイ（要承認・未実施）

```sh
cd /opt/misskey
cp compose.yml compose.yml.bak-tr-20261111 && cp -p .env .env.bak-tr-20261111
# .env に1行足す（キーは画面にもログにも出さない）
#   TRANSLATE_API_KEY=<Command Code のキー>
patch -p1 --dry-run < /opt/Misskey-A55/example/compose.translate.diff && patch -p1 < /opt/Misskey-A55/example/compose.translate.diff
docker compose up -d web          # web だけを作り直す。queue と cloudflared はそのまま
curl -s -X POST http://127.0.0.1:3000/api/meta -H 'content-type: application/json' -d '{}' | grep -o '"translatorAvailable":[a-z]*'
```

そのあと:

1. Cloudflare で `/vite/` 以下のキャッシュを消す（Purge Everything でもいい）。エッジが古いチャンクを最長30日返し続けるため。
2. 各端末で Ctrl+Shift+R する。

キャッシュ用のテーブルは、初回の翻訳で自動的に作られる。先に作っておくなら `example/translate.sql` を流す。

## ロールバック

```sh
cd /opt/misskey && cp compose.yml.bak-tr-20261111 compose.yml && docker compose up -d web
# 任意: drop table a55_note_translation, a55_translate_usage;
```

## v14: 投稿フォームの韓国語翻訳（手動のみ）

- 投稿フォーム（返信・引用ダイアログも同じ部品）のフッター、メンションボタンの右に「あ」ボタン（ツールチップ「韓国語に翻訳」）。
- 押すと下書きの本文（と注釈がオンなら注釈）を `notes/translate` に `a55draft:{text,cw}`・`targetLang:'ko'` で送る。noteId なし。サーバーは DB キャッシュを使わず、ユーザー＋本文ハッシュのメモリ LRU（200件）だけ。日次上限・ブレーカー・600回/時の制限は共通。
- 本文はこう置き換わる（編集可能）:

```
<韓国語訳>

---
<日本語原文>

※機械翻訳を使用しています / 기계 번역을 사용했습니다
```

- 返信の先頭メンションは翻訳に送らず、先頭に1回だけ残す。注釈は「韓国語 / 日本語」。
- もう一度押すと翻訳前の下書きに戻る（翻訳後に編集していたら確認あり）。Ctrl+Z でも本文は戻る（注釈は戻らないので、注釈ごと戻すならボタン）。
- 失敗しても下書きはそのまま。最大文字数を超えたら警告（投稿ボタンも本家どおり無効になる）。
- 注記は MFM の `$[small]` を使わずプレーンテキスト。Mastodon などでは MFM が生の文字で見えるため。
