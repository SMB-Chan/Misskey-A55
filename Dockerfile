# TS-233 runtime. The product is this image, not the upstream tag.
# 2026.10.1 is a frozen substrate. Behavior lives in patch-built.mjs.
# A newer substrate is a deliberate retarget: the patch build fails closed
# when a pattern no longer matches.
# 2026.10.1 already ships Node 26.12.1 (Oct 2026 security release), so the
# fixednode stage used on 2026.10.0 is gone.
FROM misskey/misskey:2026.10.1

USER root

# Native bcrypt for the bundle rewrite. Installed aside from the pnpm
# workspace so the backend package.json is left untouched.
# Build this image on the NAS (linux/arm64). npm selects the matching
# @node-rs/bcrypt binary for the builder's CPU.
RUN cd /tmp \
 && npm init -y >/dev/null 2>&1 \
 && npm install --no-audit --no-fund --loglevel=error @node-rs/bcrypt@1.10.9 \
 && mkdir -p /misskey/packages/backend/node_modules \
 && cp -a /tmp/node_modules/@node-rs /misskey/packages/backend/node_modules/

# Fail the build if the native module does not load on this CPU/Node, or if
# hash() reuses a salt, or if an old-style hash no longer verifies.
RUN cd /misskey/packages/backend && node -e 'const b=require("@node-rs/bcrypt");(async()=>{const a=await b.hash("x",4),c=await b.hash("x",4);if(a.slice(7,29)===c.slice(7,29))throw new Error("salt reused");if(!(await b.compare("x",a))||await b.compare("y",a))throw new Error("bcrypt compare broken");const o=b.hashSync("x",4,b.genSaltSync(4));if(!b.compareSync("x",o))throw new Error("old hash does not verify")})().catch(e=>{console.error(e);process.exit(1)})'

COPY patch-built.mjs /tmp/a55-patch-built.mjs

# ActivityPub cache lifetimes, then the A55 bundle and sharp patches.
# The sed is quote-agnostic and digit-boundary-anchored so max-age=300
# and max-age=31536000 are left alone.
RUN find /misskey/packages/backend/built -name '*.js' \
      -exec sed -i -E "s/max-age=180([^0-9])/max-age=1800\1/g; s/max-age=180\$/max-age=1800/g; s/max-age=30([^0-9])/max-age=300\1/g; s/max-age=30\$/max-age=300/g" {} + \
 && node /tmp/a55-patch-built.mjs \
 && rm -f /tmp/a55-patch-built.mjs

# Peers render NodeInfo software.name plus software.version. The name stays
# "misskey". Only built/meta.json changes: config.ts reads it at startup into
# NodeInfo, /api/meta, and the User-Agent. The frontend bundle keeps 2026.10.1,
# so locale URLs and the local about page stay on that string.
# 2026.10.1-A55.9 is a semver pre-release and sorts before 2026.10.1.
RUN node -e 'const fs=require("node:fs");const p="/misskey/built/meta.json";const j=JSON.parse(fs.readFileSync(p,"utf8"));const ok=["2026.10.1","2026.10.1-A55.9"];if(!ok.includes(j.version))throw new Error("unexpected meta.version: "+j.version);j.version="2026.10.1-A55.9";fs.writeFileSync(p,JSON.stringify(j));const again=JSON.parse(fs.readFileSync(p,"utf8"));if(again.version!=="2026.10.1-A55.9")throw new Error("meta.json write failed");'

# smb-chan.dev skin (Level 1). Data-only patch: the vite manifest entry css[]
# is rendered by the stock backend HtmlTemplateService as <link rel=stylesheet>
# in array order, so the skin loads right after the base constants chunk.
# patch-skin.mjs fails closed if the manifest shape changes upstream.
COPY skin/smbchan-skin-v2.css /misskey/built/_frontend_vite_/assets/smbchan-skin-v2.css
COPY patch-skin.mjs /tmp/a55-patch-skin.mjs
RUN node /tmp/a55-patch-skin.mjs \
 && rm -f /tmp/a55-patch-skin.mjs

# The base image preloads jemalloc. Return freed pages sooner and use fewer
# arenas so the container's resident set stays well under its 768m cap; the
# 2GB host cannot afford retained dirty pages while QTS is swapping.
ENV MALLOC_CONF=dirty_decay_ms:5000,muzzy_decay_ms:5000,narenas:2

USER misskey
