# Misskey-A55

Misskey を小さなサーバーで動かすための**ランタイム最適化レイヤー**です。
公式イメージ `misskey/misskey:2026.11.0` の上に、ビルド済みバンドルへの薄いパッチを
重ねた派生イメージを作ります。Misskey 本体の再ビルドは不要で、`docker build` で適用できます。

- 発端は ARM Cortex-A55 搭載 NAS（QNAP TS-233, 2GB RAM）向けの最適化。2026-10-25 に VPS（09ubuntu, 2 vCPU / 7.4GB）へ移管し、現在も同じ思想（1 イベントループ・少メモリ・連合を止めない）で運用しています
- 現行の稼働イメージ: `misskey/misskey:2026.11.0-a55v20-tr`（smb-chan.dev）
- `patch-built.mjs` を含むすべてのパッチは**fail-closed**: ビルド済み JS のパターンが一つでも見つからなければビルドが失敗する。ベースイメージのバンドル形が変わったことが、起動後のSyntaxErrorではなくビルド時に分かる
- 2026.11.0 は rolldown 製のバンドルで `bcryptjs` / `blurhash` がチャンク内に埋め込まれているため、`node_modules` を差し替えても動いているサーバーは変わらない。パッチはビルド済み JS と sharp の実体を直接書き換える

## イメージチェーン

`Dockerfile.vXX` は各バージョンの内容をヘッダーコメントに記録し、新しいものは古いものの上に差分だけを重ねます。

| ファイル | 内容 |
|---|---|
| `Dockerfile` | 2026.10.0 時代のランタイム最適化（歴史的経緯） |
| `Dockerfile.tr` | `a55v11` の上に A55-TR 自動翻訳だけを重ねたもの（v12 以降は本流に統合） |
| `Dockerfile.v15` | 2026.11.0 基板への移行 + A55-TR 自動翻訳 |
| `Dockerfile.v16` | + A55-MFM（MFM アシスト）、A55-spam（スパムスコアリング） |
| `Dockerfile.v17` | + `patch-vue-tg.mjs`（Vue 3.5.44 のネスト TransitionGroup でタイムラインが真っ白になる crash 修正） |
| `Dockerfile.v18` | + 翻訳 CW バーの null children → comment vnode 修正。チャンク接頭辞 `A55v18CWx` に改名して immutable キャッシュを強制再取得。NodeInfo `2026.11.0-A55.13` |
| `Dockerfile.v19` | + `patch-mfm-guard.mjs`（MFM レンダリング DoS のクライアント側ガード）。接頭辞 `A55v19MGx`。NodeInfo `2026.11.0-A55.14` |
| `Dockerfile.v20` | + `patch-frontend-version.mjs`（クライアント・embed・Service Worker にフォーク版バージョン `2026.11.0+MisskeyA55` を焼き込み、ロケール JSON を新バージョン名でも提供）。NodeInfo `2026.11.0+MisskeyA55`。接頭辞 `A55v20VAx` |

2026.11.0 は `packages/backend/scripts/compile_config.js` が削除され、公式 CMD が
`node scripts/start.mjs --migrate` に変わったため、起動コマンドは compose 側で明示しています。

## 最適化

| 対象 | 内容 |
|---|---|
| パスワード | バンドルされた bcryptjs の `hash` / `compare` を `@node-rs/bcrypt`（ネイティブ）に付け替える。既存の `$2b$` ハッシュはそのまま検証できる。ビルド時に salt 再利用・検証失敗をテストし、落ちたらビルド失敗 |
| blurhash | `getBlurhash` が sharp で元画像を展開する前に固定プレースホルダを返す。アップロードとリモートファイル取り込みで libvips のデコードが走らない |
| sharp | `cache(false)` と `concurrency(1)` |
| メモリキャッシュ | `MemoryKVCache` の件数上限を 2048 にする。公開鍵と絵文字は TTL 12 時間で件数の天井が無いとヒープが膨らむ。あふれた分は DB から読み直す |
| ジョブ | 未設定時のフォールバックを VPS 向けの値にする。**`default.yml` の明示値が優先される** |
| HTTP エージェント | 配送ソケットの下限を 256 から 8 にする |
| サーバーメトリクス | `serverStats` チャンネルを `requireCredential` 化し、`server-info` は匿名リクエストにプレースホルダ(`?`/`0`)を返す。2 秒周期の `systeminformation` サブシェル起動（毎回約1.2秒）を `/proc/*` 直読み（0.3ms以下・子プロセス0）に置き換える |
| ActivityPub | 応答の `max-age` を 30→300 秒、180→1800 秒にする。`300` と `31536000` は変えない |
| 未知アカウントの Delete | オブジェクトがアクター自身の URI で、そのユーザーが DB に無い Delete は取得も登録もしない。ノート削除は従来どおり |
| アカウント削除 | ノート 20 件ずつ・ファイル 8 件ずつ、チャンク間に 40ms 空ける。一括 DELETE がイベントループを埋めてガードに殺されるのを防ぐ |
| リンクの `/files/` | `isLink` のアクセスキーはリモート URI へ 302 する。種別判定のためのダウンロードをしない |
| リモート媒体 | リンクスルー運用（後述）。`uploadFromUrl` の既知 URI は DB 参照だけで返す |
| jemalloc | `MALLOC_CONF=dirty_decay_ms:5000,muzzy_decay_ms:5000,narenas:2`。解放済みページの残留を減らし cgroup 圧迫を下げる |
| ピン留め解決 | リモートの `featured`（プロフィールピン）を取得しない |
| フォロー収集 | `following` / `followers` コレクションの公開判定 HTTP をしない |
| 連合先の見た目 | 連合先メタデータは NodeInfo だけ取る。HTML・manifest・favicon の HEAD はしない |
| 外向き IPv4 | `outgoingAddressFamily: ipv4` と `--dns-result-order=ipv4first` |
| libuv | `UV_THREADPOOL_SIZE=4` |
| 通知の折りたたみ | 30 分以内の同一ユーザー連続通知（リアクション・リノート・フォロー系）を1枠に束ね、「さらに N 件表示」で開閉。返信・メンション・引用は折りたたまない。WebSocket 受信にも対応 |
| web / queue 分離 | `MK_DISABLE_CLUSTERING=1` で web と queue を1コンテナ1プロセス化し、`pnpm` ラッパーを介さず `node scripts/start.mjs` で直接起動。`--require a55-guard.cjs` でイベントループ監視を仕込む（`example/compose.yml` 参照） |

プレースホルダは中性色の固定 blurhash です。投稿画像のぼかしプレビューの色は元画像を反映しません。

## 連合先への表示

NodeInfo の `software.name` は `misskey` 固定（名前を変えると相手が Misskey として扱わなくなる）で、バージョンは `2026.11.0+MisskeyA55`（v20 以降）。semver の**ビルドメタデータ**表記で、比較上は `2026.11.0` と同等になる（v19 までの `-A55.14` プレリリースは実際のリリースより前と解釈されるため、v20 でこちらに移行した）。Misskey は相手のバージョン文字列では機能を切り替えず、配送を止めるのは管理画面で指定したソフトとバージョン範囲に一致したときだけです。相手は NodeInfo をキャッシュするため、表示は相手が次に取りに来た後に切り替わります。

## リモート媒体のリンクスルー

`meta` の次の 3 フラグを false にすると、新しいリモートファイルは `isLink` で登録され、
ダウンロードも sharp も走りません。

```sql
update meta set "cacheRemoteFiles" = false, "proxyRemoteFiles" = false,
                 "cacheRemoteSensitiveFiles" = false;
```

`patch-built.mjs` はリンク経路からさらにネットワーク取得を消します:

- **既知 URI の高速返却**: `uploadFromUrl` の先頭で `drive_file` を `uri` / `url` で検索し、登録済みならダウンロードなしで返す
- **リンクの完全スキップ**: `isLink` のとき `downloadUrl` を呼ばず、URL の拡張子から `type` を、URL 文字列のハッシュから md5 代用値を合成する。`addFile` 側も `getFileInfo` をリンク時にスキップする。2つのパッチは組でバージョンされている

トレードオフ: 新しいリモート画像は閲覧時に相手サーバーの CDN から直接読む。相手が消した画像は過去ノートで表示できなくなる。ロールバックは 3 フラグを true に戻すだけ（即時・可逆）。

## A55-TR: 自動翻訳

韓国語ノート（public/home）が画面に入ったら本文と CW を日本語訳に差し替え、「原文を表示」で戻せる。プロバイダは OpenAI 互換 API、Postgres キャッシュ・1日上限・同時呼び出し集約・ブレーカー付き。投稿フォームから韓国語へ翻訳する下書き支援（v14）もある。

詳細・環境変数・デプロイ手順は [README-translate.md](README-translate.md) を参照。

## A55-MFM: MFM アシスト

翻訳エンドポイントにフックした `notes/translate` の `a55mfm` 経路で、LLM に MFM 記法を生成させ、`mfm-js` と公式の `MFM_TAGS` / `MFM_PARAMS` 一覧（2026.11.0 の `packages/frontend-shared/js/const.ts` と同一）で検証してから返す。不正な MFM は返らない。`A55_MFM=1` と API URL/キーがあるときだけ有効。日次上限 `A55_MFM_DAILY_REQ`（既定 100）。

## A55-spam: スパムスコアリング

`NoteCreateService` の `insertNote` 直後にフックする（`patch-spam.mjs`）。

- **停止・削除はしない**。判定結果は abuse_user_report の作成と、任意の Webhook 通知（`A55_SPAM_WEBHOOK_URL`）だけ
- 安価なヒューリスティック（連投・大量メンション・新規アカウント等、スコア `A55_SPAM_HEURISTIC_MIN` 未満は除外）で事前フィルタし、通過したものだけ LLM 判定（しきい値 `A55_SPAM_THRESHOLD` 既定 0.8、日次 `A55_SPAM_DAILY_REQ` 既定 200）
- Webhook ペイロードにはノート本文・CW を**含めない**（noteId・acct・スコア・理由・reportId のみ）。外部の通知先に本文が流れない設計

## MFM レンダリングガード（v19）

MFM の描画コストはノート本文の文字数でなく AST の展開に比例するため、巨大・深いネストの MFM がクライアントの CPU を食い尽くす（レンダリング DoS）。`patch-mfm-guard.mjs` は共有 MFM レンダラ（`createMfmRenderer`）に2点フックする:

1. **AST 入力**: パース済みノードをガード・キャッシュし、制限超過部分は簡略化する（元データは書き換えない）
2. **ルート出力**: 簡略化したとき「重いMFMを一部簡略表示しました」の注意書きを添える（plain / nowrap 描画には出さない）

ノートの「…」メニューにブラウザごとの ON/OFF 項目を追加（`patch-translate.mjs` のメニュー改造を利用）。接頭辞 `A55v19MGx` に改名して immutable キャッシュ済みブラウザに新しいランタイムを強制取得させる。

## smb-chan スキン

`skin/smbchan-skin-v2.css` を `built/_frontend_vite_/assets/` に置き、HTML に link タグを差し込むデータのみのパッチ（`patch-skin.mjs`）。

## フォークバージョンの表示 (v20)

バックエンド（NodeInfo・`/api/meta`・User-Agent）は `built/meta.json` のバージョン
`2026.11.0+MisskeyA55` を返すが、クライアント側はビルド時に焼き込まれた生の
`2026.11.0` 定数を持つ（概要ページ・初期表示の「Misskey v2026.11.0」など）。
`patch-frontend-version.mjs` はこの定数をすべて置き換える:

- `_frontend_vite_`（290 箇所: 概要・Welcome・更新モーダル・テーマキャッシュ判定・analytics ほか）、`_frontend_embed_vite_`（29 箇所）、`_sw_dist_/sw.js`（4 箇所: キャッシュ名・ロケール取得・通知本文）
- **ロケール JSON の複製**: クライアントと SW は `/assets/locales/<lang>.<version>.json` をバージョン付き URL で取得するため、`xx-YY.2026.11.0+MisskeyA55.json` を同内容で追加する（旧名は残す）。静的配信（@fastify/static）はパス内の `+` をそのまま扱える
- 置換は fail-closed（件数の下限チェック・全ファイル構文チェック）。`2026.11.0+MisskeyA55` は semver ビルドメタデータなので、クライアント内のバージョン比較（更新バナー等）でも `2026.11.0` と同等に扱われる
- チャンク接頭辞は `A55v20VAx` に改名され、全コンテンツパッチ適用後にリネームする（v20 でリネームを最後に移した）ため、公開チャンクは全パッチ済み

## 検索 (Meilisearch)

`default.yml` で `fulltextSearch.provider: meilisearch` を有効にしている（v16 以降の構成）。
インデックスは `<hostname>---notes`。過去ノートは自動索引されないので、DB から
JSONL エクスポート→ Meilisearch へ手動バックフィルする（`createdAt` はノート id の
aidx 部から復元する必要がある）。

## a55-guard: イベントループ監視

`a55-guard.cjs` を `.config/` に置き、`NODE_OPTIONS` に `--require` で読み込む。
起動から 150 秒は起動処理を見送り、その後は別スレッドがイベントループの心拍を見る。

- 45 秒止まったら実行中ジョブを Redis の delayed へ退避してから、そのプロセスだけを止める。Misskey が fork し直すので HTTP は続き、受信キューが先に流れる。同じジョブが再び止めたら待ち時間を倍にして最大 1 時間まで後ろへ回す
- **毒ジョブの断裁**: 同一ジョブの停滞が 3 回（`POISON_STRIKES`）に達したら退避せず破棄（ジョブ本体・delayed・lock を削除）
- **起動時スイープ**: `a55:stall:*` を走査し、ストライク 3 以上を一掃
- **イベント履歴**: 停滞・断裁・スイープの結果を `<prefix>:a55:events`（最新 100 件）に記録

```sh
docker exec misskey-redis redis-cli lrange smb-chan.dev:a55:events 0 -1
```

## 使い方

VPS 上でビルドする（`@node-rs/bcrypt` のネイティブバイナリはビルドした CPU 向けのものが入る）。

```sh
cd /opt/Misskey-A55
docker build -f Dockerfile.v20 -t misskey/misskey:2026.11.0-a55v20-tr .
# compose.yml の image を新タグにして docker compose up -d web queue
```

- `.config/default.yml` と `.env`（`TRANSLATE_API_KEY` 等）は compose のマウントで供給する。キーは画面にもログにも出さない
- `example/` に Misskey + PostgreSQL 18 + Redis 7 + Meilisearch + cloudflared のテンプレート、ジョブ設定の `a55.config.yml`、翻訳キャッシュの `translate.sql`、チャート・プレビュー無効化の `v3-meta.sql` がある。`.config` 内のパスワードは自分のものに書き換える

## 注意事項

- ベースイメージ（`FROM misskey/misskey:2026.11.0`）を上げたら対応する `Dockerfile.vXX` を更新して再ビルドする。バンドルの形が変わるとパッチが fail-closed で止まる
- フロントエンドのパッチではチャンク接頭辞の改名（`A55v18CWx`, `A55v19MGx`, `A55v20VAx`…）で immutable キャッシュ（`max-age=2592000`）を確実に無効化する。改名したら Cloudflare のキャッシュ削除＋端末のスーパーリロード（Ctrl+Shift+R）も案内する
- `clusterLimit` は 1 のまま。ワーカーを増やすと常駐メモリが倍になり、ガードの単一イベントループ前提が崩れる
- ガードは単一イベントループ設計を前提としている。クラスタリングの有効化やジョブ並列の大幅引き上げはしない

## 履歴

QNAP TS-233（2GB）時代の詳細（2026.10.0 ベース、v1〜v11、リンクスルー導入の経緯等）は、このリポジトリの git 履歴（2026-10-18 までのコミット）に残っています。

## ライセンス

パッチ部分は自由に利用・改変してください。Misskey 本体のライセンスは
[misskey-dev/misskey](https://github.com/misskey-dev/misskey) に従います。
