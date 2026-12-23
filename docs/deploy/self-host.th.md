# ตั้งเซิร์ฟเวอร์ Thoth เอง

<!-- repo-only:start -->
[English](self-host.md) · **ภาษาไทย**
<!-- repo-only:end -->

เซิร์ฟเวอร์ Thoth เก็บเวิร์กสเปซที่แชร์กัน แอปเดสก์ท็อปใช้งานได้โดยไม่ต้องมีเซิร์ฟเวอร์ ต้องมีก็ต่อเมื่อจะทำงานกับคนอื่น
เซิร์ฟเวอร์คือคอนเทนเนอร์หนึ่งตัว (Node.js 24) กับฐานข้อมูล จะเป็น PostgreSQL 14 ขึ้นไป หรือ PGlite ก็ได้ PGlite คือ
PostgreSQL ที่รันอยู่ในโปรเซสของเซิร์ฟเวอร์เอง และเก็บข้อมูลไว้ในโฟลเดอร์ ค่าตั้งทั้งหมดอยู่ใน
[`apps/server/README.md`](../../apps/server/README.md) (ภาษาอังกฤษ)

ใช้ได้ทั้ง Docker และ Podman คำสั่งด้านล่างเขียนเป็น `docker compose` ถ้าใช้ Podman ให้พิมพ์ `podman compose` แทน

## เลือกแบบที่เหมาะกับคุณ

| คุณมี | ใช้ | การลงชื่อเข้าใช้ |
| --- | --- | --- |
| ใช้ในบ้านหรือทีมเล็ก และอยากดูแลให้น้อยที่สุด | [`compose.pglite.yaml`](../../compose.pglite.yaml): คอนเทนเนอร์เดียว วอลุ่มเดียว ไม่มีรหัสผ่านฐานข้อมูล | ชื่อผู้ใช้และรหัสผ่าน โทเคน หรือผู้ให้บริการด้านล่าง |
| ทีม หรืออยากขยายทีหลัง | [`compose.yaml`](../../compose.yaml): เซิร์ฟเวอร์พร้อม PostgreSQL ของตัวเอง | ชื่อผู้ใช้และรหัสผ่าน โทเคน หรือผู้ให้บริการด้านล่าง |
| PostgreSQL ของคุณเอง (แบบ managed หรือไม่ก็ได้) และผู้ให้บริการ OpenID Connect | [`compose.external.yaml`](../../compose.external.yaml): เฉพาะเซิร์ฟเวอร์ | ผู้ให้บริการของคุณ (Keycloak, Authentik, Zitadel, Entra ID...), Google หรือ GitHub |
| เครื่องที่มี Node.js และไม่ใช้คอนเทนเนอร์ | `node apps/server/src/main.ts` จากโค้ดที่โคลนมา | เหมือนข้างบน |

<!-- REVIEW -->

## อิมเมจคอนเทนเนอร์

`ghcr.io/creaml4tt3/thoth-server` สำหรับ `linux/amd64` และ `linux/arm64` ออกพร้อมทุกเวอร์ชัน:

| แท็ก | ตาม |
| --- | --- |
| `0.2.7` | เวอร์ชันนั้นเท่านั้น เหมาะกับใช้งานจริง เพราะคุณเลือกเองว่าจะขยับเมื่อไร |
| `0.2` | เวอร์ชันล่าสุดของ 0.2 |
| `latest` | เวอร์ชันล่าสุด ค่าเริ่มต้นในไฟล์ compose |

ตั้ง `THOTH_VERSION=0.2.7` (ใน shell หรือในไฟล์ `.env` ข้างไฟล์ compose) เพื่อล็อกเวอร์ชัน ถ้าโคลนโค้ดมา
`docker compose up --build -d` จะสร้างอิมเมจจากซอร์สแทน

### PGlite หรือ PostgreSQL

| | PGlite (`compose.pglite.yaml`) | PostgreSQL (`compose.yaml`, `compose.external.yaml`) |
| --- | --- | --- |
| รันที่ไหน | ในโปรเซสของเซิร์ฟเวอร์ `DATABASE_URL=pglite:///data/db` | เป็นเซิร์ฟเวอร์ของตัวเอง |
| ต้องดูแล | วอลุ่มเดียว | ฐานข้อมูล รหัสผ่าน และวอลุ่มของมัน |
| การเขียน | ทีละรายการ | หลายรายการพร้อมกัน |
| จำนวนเซิร์ฟเวอร์ | หนึ่งตัวต่อโฟลเดอร์ข้อมูลเท่านั้น | กี่ตัวก็ได้ |
| สำรองข้อมูล | ไฟล์เดียว: **Download backup** ในหน้าผู้ดูแล หรือ `node src/cli.ts backup` | `pg_dump` |
| เหมาะกับ | ใช้ในบ้านหรือทีมเล็ก | ทีมใหญ่ขึ้น หลายเซิร์ฟเวอร์ หรือฐานข้อมูลแบบ managed |

SQL และ migration เหมือนกันทั้งสองแบบ **หนึ่งโฟลเดอร์ PGlite ต่อหนึ่งโปรเซส:** เซิร์ฟเวอร์จองโฟลเดอร์ไว้ด้วยไฟล์ล็อกข้าง ๆ
(`/data/db.lock`) ถ้ามีเซิร์ฟเวอร์ตัวที่สองหรือคำสั่ง CLI มาเปิดโฟลเดอร์ระหว่างที่ตัวแรกรันอยู่ จะถูกปฏิเสธพร้อมข้อความ
`the PGlite data folder is in use by process ...` ดังนั้นคำสั่ง CLI ทุกคำสั่งที่เปิดฐานข้อมูล (`migrate`, `create-user`,
`make-admin`, `backup`...) ต้องรันตอนหยุดเซิร์ฟเวอร์ไว้ ตามตัวอย่างด้านล่าง การย้ายข้อมูลระหว่าง PGlite กับ PostgreSQL
ต้อง dump แล้ว restore ซึ่งยังไม่มีเครื่องมือให้ จึงควรเลือกก่อนมีข้อมูล

## แบบที่ 0: คอนเทนเนอร์เดียวด้วย PGlite

ไม่ต้องโคลนโค้ด:

```sh
mkdir thoth && cd thoth
curl -fsSLO https://raw.githubusercontent.com/Creaml4tt3/thoth/main/compose.pglite.yaml
docker compose -f compose.pglite.yaml up -d
curl http://127.0.0.1:8080/api/v1/capabilities      # เซิร์ฟเวอร์ตอบกลับ
```

จากนั้นตั้งตัวเองเป็นผู้ดูแล: ดู[ลงชื่อเข้าใช้ครั้งแรก](#ลงชื่อเข้าใช้ครั้งแรก) <!-- REVIEW -->

ฐานข้อมูล ไฟล์ล็อก และไฟล์แนบ อยู่ในวอลุ่ม `data` (`/data`) ทั้งหมด ถ้าจะสร้างผู้ใช้และโทเคนด้วย CLI ให้หยุดเซิร์ฟเวอร์
รันคำสั่งในคอนเทนเนอร์ชั่วคราว แล้วเปิดเซิร์ฟเวอร์ใหม่:

```sh
docker compose -f compose.pglite.yaml stop server
docker compose -f compose.pglite.yaml run --rm server node src/cli.ts create-user --name "Ada"   # พิมพ์ user ID ออกมา
docker compose -f compose.pglite.yaml up -d
```

หรือเปิดหน้าผู้ดูแล (ด้านล่าง) แล้วทำผ่านเบราว์เซอร์ระหว่างที่เซิร์ฟเวอร์รันอยู่ คำสั่งอื่นเหมือนแบบที่ 1 โดยทำตามแบบนี้:
`stop server` ก่อน แล้วใช้ `-f compose.pglite.yaml run --rm server` แทน `exec server` จากนั้น `up -d`

## แบบที่ 1: เซิร์ฟเวอร์พร้อมฐานข้อมูล

ไม่ต้องโคลนโค้ด:

```sh
mkdir thoth && cd thoth
curl -fsSLO https://raw.githubusercontent.com/Creaml4tt3/thoth/main/compose.yaml
printf 'THOTH_DB_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env && chmod 600 .env   # เก็บไฟล์นี้ไว้ ฐานข้อมูลสร้างด้วยรหัสนี้
docker compose up -d
curl http://127.0.0.1:8080/api/v1/capabilities      # เซิร์ฟเวอร์ตอบ
```

จากนั้นตั้งตัวเองเป็นผู้ดูแล: ดู[ลงชื่อเข้าใช้ครั้งแรก](#ลงชื่อเข้าใช้ครั้งแรก) หรือถ้าไม่ใช้หน้าผู้ดูแล ให้สร้างผู้ใช้
เวิร์กสเปซ และโทเคน: <!-- REVIEW -->

```sh
docker compose exec server node src/cli.ts create-user --name "Ada"                 # พิมพ์ ID ผู้ใช้
docker compose exec server node src/cli.ts create-workspace --name "Team"           # พิมพ์ ID เวิร์กสเปซ
docker compose exec server node src/cli.ts add-member --workspace <workspace-id> --user <user-id> --role owner
docker compose exec server node src/cli.ts create-token --user <user-id> --out /data/ada.token
docker compose cp server:/data/ada.token ./ada.token                                # ส่งให้ Ada แบบส่วนตัว
```

ในแอปเดสก์ท็อป: **Settings → Servers → Add server** ใส่ที่อยู่ของเซิร์ฟเวอร์และโทเคน ถ้าอยากให้ทุกคนลงชื่อเข้าใช้ด้วยบัญชี
แทนโทเคน ให้เพิ่มค่าการลงชื่อเข้าใช้จากแบบที่ 2 ลงใน `environment:` ของ service `server`

## ลงชื่อเข้าใช้ครั้งแรก

ถ้าใช้ `compose.yaml` หรือ `compose.pglite.yaml` โดยไม่ตั้งค่าอื่น ให้ทำบนเครื่องที่รันเซิร์ฟเวอร์:

1. หารหัสตั้งค่าในล็อก: `docker compose logs server | grep "admin setup code"` (เติม `-f compose.pglite.yaml`
   ถ้าใช้ไฟล์นั้น) บรรทัดนั้นจะเป็น
   `admin setup code (single use, 1 hour): <code>. Open http://127.0.0.1:8080/admin/setup and enter it.`
2. เปิด `http://127.0.0.1:8080/admin/setup` ในเบราว์เซอร์บนเครื่องเดียวกัน ใส่รหัส แล้วสร้างชื่อผู้ใช้และรหัสผ่าน (หรือลงชื่อเข้าใช้
   ด้วยผู้ให้บริการ หรือวางโทเคนเข้าถึงส่วนตัว) บัญชีนั้นจะเป็นผู้ดูแลเซิร์ฟเวอร์ ล็อกจะบอกพอร์ต 8080 เสมอ ซึ่งเป็นพอร์ตในคอนเทนเนอร์ ถ้าคุณตั้ง
   `THOTH_PORT` ใน `.env` ให้ใช้พอร์ตนั้นแทน
3. ในแอปเดสก์ท็อปบนเครื่องเดียวกัน: **Settings → Servers → Add server** ใส่ `http://127.0.0.1:8080` (หรือ `THOTH_PORT`
   ของคุณ) แล้วกด **Sign in** ด้วยชื่อผู้ใช้และรหัสผ่านนั้น <!-- REVIEW -->

รหัสใช้ได้ครั้งเดียว ภายในหนึ่งชั่วโมง และทุกครั้งที่เริ่มเซิร์ฟเวอร์ระหว่างที่ยังไม่มีผู้ดูแล จะได้รหัสใหม่ ใครที่อ่านล็อกของเซิร์ฟเวอร์ได้ก็ใช้
รหัสนี้ได้ จึงต้องเก็บล็อกไว้เป็นความลับจนกว่าจะมีผู้ดูแล รหัสที่ผิดหรือใช้ไปแล้วได้คำตอบเดียวกันทุกครั้ง และการลองตั้งค่าถูกจำกัดต่อ IP <!-- REVIEW -->

**หน้าขึ้นว่า "The setup page needs HTTPS here"?** หน้านี้มีรหัสตั้งค่า จึงเปิดได้เฉพาะบนเครื่องที่รันเซิร์ฟเวอร์ (HTTP ธรรมดาที่
`127.0.0.1` หรือ `localhost` เมื่อไม่ได้ตั้ง `PUBLIC_URL`) หรือผ่าน HTTPS ทางพร็อกซีที่เซิร์ฟเวอร์เชื่อถือ ถ้า `PUBLIC_URL` เป็น https
ให้ตั้ง `TRUST_PROXY=true` เมื่ออยู่หลังพร็อกซี TLS (ดู[HTTPS](#https)) รีสตาร์ต แล้วเปิด `https://<เซิร์ฟเวอร์ของคุณ>/admin/setup`
ในกรณีนี้หน้าจะไม่เปิดที่ `http://127.0.0.1` เพราะฟอร์มจะส่งจากที่อยู่อื่น หรือข้ามหน้านี้ไปเลย: ตั้ง `ADMIN_PASSWORD` (ด้านล่าง)
หรือใช้ CLI (`make-admin` ดู[หน้าผู้ดูแล](#หน้าผู้ดูแล)) <!-- REVIEW -->

สำหรับคนอื่น ให้สร้างบัญชีในแท็บ **Users** ของหน้าผู้ดูแลพร้อมชื่อผู้ใช้ หน้านั้นจะแสดงรหัสผ่านชั่วคราวครั้งเดียว ใช้ได้ 72 ชั่วโมง และ
เจ้าของบัญชีจะตั้งรหัสผ่านของตัวเองตอนลงชื่อเข้าใช้ครั้งแรก ถ้าลืมรหัสผ่าน ใช้ **Reset password** ในแท็บเดียวกัน ส่วนรหัสผ่านของ
ผู้ดูแลรีเซ็ตได้บนเครื่องโฮสต์เท่านั้น (ดู[เข้าระบบไม่ได้](#เข้าระบบไม่ได้)) รหัสผ่านยาว 15 ถึง 256 ตัวอักษร และรหัสผ่านที่คนใช้กัน
บ่อยจะถูกปฏิเสธ <!-- REVIEW -->

ผ่าน HTTP ธรรมดา การลงชื่อเข้าใช้ด้วยรหัสผ่านใช้ได้เฉพาะบนเครื่องที่รันเซิร์ฟเวอร์ (`127.0.0.1` หรือ `localhost`) อุปกรณ์อื่นต้องใช้
HTTPS: ดู[HTTPS](#https) ถ้าจะปิดการลงชื่อเข้าใช้ด้วยรหัสผ่าน ให้ตั้ง `THOTH_PASSWORD_SIGNIN=off` ใน `.env`
(`PASSWORD_SIGNIN=off` ใน `server.env` ถ้าใช้ `compose.external.yaml`) แล้วรัน `docker compose up -d` <!-- REVIEW -->

### ข้ามรหัสตั้งค่า: `ADMIN_PASSWORD`

ถ้าอยากมีผู้ดูแลก่อนคำขอแรก ให้ใส่ค่านี้ใน `.env` ก่อนเริ่มครั้งแรก (ถ้าใช้ `compose.external.yaml` ให้ใส่ `ADMIN_USERNAME` และ
`ADMIN_PASSWORD` ใน `server.env`):

```sh
THOTH_ADMIN_USERNAME=ada          # ไม่ใส่ก็ได้ ค่าเริ่มต้นคือ admin
THOTH_ADMIN_PASSWORD=<รหัสผ่านยาว 15 ตัวอักษรขึ้นไป>
```

ตอนเริ่ม ก่อนตอบใคร เซิร์ฟเวอร์จะสร้างบัญชีนั้นเป็นผู้ดูแล และเขียนล็อก
`Created the admin account "ada" from ADMIN_PASSWORD. ...` ลงชื่อเข้าใช้ด้วยบัญชีนั้น แล้วคุณจะต้องตั้งรหัสผ่านใหม่ทันที
หลังจากนั้นรหัสใน `.env` จะใช้ไม่ได้อีก เซิร์ฟเวอร์จะไม่เริ่ม และบอกชื่อค่าตั้ง (ไม่บอกค่า) เมื่อรหัสผ่านสั้นไป ยาวไป หรือคนใช้บ่อยเกินไป
เมื่อชื่อผู้ใช้ไม่ถูกต้องหรือเป็นของบัญชีที่ไม่ใช่ผู้ดูแล หรือเมื่อปิดการลงชื่อเข้าใช้ด้วยรหัสผ่านไว้ ถ้ามีผู้ดูแลอยู่แล้ว ค่านี้จะถูกข้าม และล็อก
จะบอกว่า `ADMIN_PASSWORD is ignored: an admin exists. Remove it.` <!-- REVIEW -->

จากนั้นให้เอาออก:

1. ลบบรรทัดนั้นออกจาก `.env` หรือ `server.env`
2. รัน `docker compose up -d` (เติม `-f` ไฟล์ของคุณ) ซึ่งสร้างคอนเทนเนอร์ใหม่ (`restart` จะยังใช้ค่าเดิม)
3. ตรวจโดยไม่พิมพ์ค่าออกมา:
   `docker compose exec server sh -c '[ -z "${ADMIN_PASSWORD:-}" ] && echo "ADMIN_PASSWORD is not set" || echo "ADMIN_PASSWORD is still set"'` <!-- REVIEW -->

### เข้าระบบไม่ได้

ถ้าลืมชื่อผู้ใช้หรือรหัสผ่านของผู้ดูแล ให้รีเซ็ตบนเครื่องโฮสต์ `list-admins` จะพิมพ์ ID ชื่อที่แสดง และชื่อผู้ใช้ของผู้ดูแลแต่ละคน
(ไม่พิมพ์อีเมล) ส่วน `reset-password` จะเขียนรหัสผ่านชั่วคราวลงไฟล์ และออกจากระบบบัญชีนั้นทุกที่ ถ้าใช้ PGlite
(เปิดโฟลเดอร์ได้ทีละโปรเซสเดียว):

1. `docker compose stop server`
2. `docker compose run --rm server node src/cli.ts list-admins`
3. `docker compose run --rm server node src/cli.ts reset-password --username <name> --out /data/reset.txt`
4. อ่านไฟล์ (`docker compose run --rm server cat /data/reset.txt`) แล้วลบทิ้ง
   (`docker compose run --rm server rm /data/reset.txt`)
5. `docker compose start server`

เติม `-f compose.pglite.yaml` ในทุกคำสั่ง ถ้าใช้ PostgreSQL ให้รันคำสั่งเดียวกันด้วย `exec` แทน `run --rm` ระหว่างที่เซิร์ฟเวอร์รันอยู่
และข้ามข้อ 1 กับ 5 จากนั้นลงชื่อเข้าใช้ด้วยรหัสผ่านชั่วคราวแล้วตั้งรหัสใหม่ <!-- REVIEW -->

## แบบที่ 2: PostgreSQL และระบบลงชื่อเข้าใช้ของคุณ

```sh
mkdir thoth && cd thoth
curl -fsSLO https://raw.githubusercontent.com/Creaml4tt3/thoth/main/compose.external.yaml
curl -fsSL https://raw.githubusercontent.com/Creaml4tt3/thoth/main/server.env.example -o server.env
chmod 600 server.env      # มีรหัสผ่านฐานข้อมูลและ client secret
# แก้ server.env: DATABASE_URL, PUBLIC_URL, OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET
docker compose -f compose.external.yaml up -d
```

- **ฐานข้อมูล** ตอนเริ่มครั้งแรก เซิร์ฟเวอร์จะสร้างตารางและรัน `CREATE EXTENSION pg_trgm` (ใช้กับการค้นหา)
  ผู้ใช้ใน `DATABASE_URL` จึงต้องมีสิทธิ์นี้ หรือให้ผู้ดูแลรันคำสั่งนี้ให้หนึ่งครั้ง ถ้าเป็นฐานข้อมูลแบบ managed ให้เติม `?sslmode=require`
- **ผู้ให้บริการลงชื่อเข้าใช้** สร้าง client แบบ confidential (authorization code flow) แล้วลงทะเบียน redirect URI
  `https://<PUBLIC_URL>/auth/callback/oidc` ส่วน Google และ GitHub ใช้ `/auth/callback/google` และ `/auth/callback/github`
  ที่อยู่ของ issuer ต้องเป็น `https`
- **บัญชี** ใครที่ผู้ให้บริการของคุณยอมให้ลงชื่อเข้าใช้ จะได้บัญชีอัตโนมัติ จากนั้นเจ้าของเวิร์กสเปซเพิ่มเขาเข้าเวิร์กสเปซ
  หรือส่งลิงก์เชิญจากในแอป
- **Connection pooler** (PgBouncer หรือโฮสต์ที่มี `-pooler`): ตั้ง `MIGRATE_ON_START=false` แล้ว migrate หนึ่งครั้งด้วย
  URL ตรง (ด้านล่าง) และตั้ง `DATABASE_POOL_MAX` ให้น้อย ให้พิมพ์ URL ที่พรอมต์ เพื่อไม่ให้ค้างในประวัติคำสั่งของเชลล์
  `-e DATABASE_URL` ที่ไม่ใส่ค่าจะส่งต่อค่าจากตรงนั้น <!-- REVIEW -->

  ```sh
  read -rs DATABASE_URL && export DATABASE_URL      # paste the direct URL; it is not shown
  docker compose -f compose.external.yaml run --rm -e DATABASE_URL server node src/cli.ts migrate
  unset DATABASE_URL
  ```

ไม่ใช้คอนเทนเนอร์: ในโค้ดที่โคลนมา รัน `pnpm install --prod --filter @thoth/server...` ตั้งตัวแปรชุดเดียวกัน แล้วรัน
`node apps/server/src/main.ts`

## HTTPS

เซิร์ฟเวอร์ใช้ HTTP ธรรมดาที่ `127.0.0.1:8080` ให้วาง reverse proxy ไว้ข้างหน้า แล้วตั้งค่า:

- `PUBLIC_URL=https://thoth.example.org` คือที่อยู่ที่ผู้ใช้เปิด ลิงก์แชร์ ลิงก์เชิญ การลงชื่อเข้าใช้ รวมถึงคุกกี้และการตรวจฟอร์มของ
  หน้าผู้ดูแล ใช้ค่านี้
- `TRUST_PROXY=true` เพื่อให้การจำกัดต่อ IP เห็นผู้ใช้จริง และให้เซิร์ฟเวอร์เชื่อ `X-Forwarded-Proto: https` จากพร็อกซี
  การลงชื่อเข้าใช้ด้วยรหัสผ่าน หน้าตั้งค่า และหน้าผู้ดูแล ต้องใช้ค่านี้เมื่ออยู่หลังพร็อกซี TLS เพราะ `PUBLIC_URL` ที่เป็น `https`
  อย่างเดียวพิสูจน์ไม่ได้ว่าไม่มีใครเข้าเซิร์ฟเวอร์ผ่าน HTTP ธรรมดา ตั้งค่านี้เฉพาะเมื่อพร็อกซีของคุณเป็นทางเข้าทางเดียว <!-- REVIEW -->

ถ้าใช้ `compose.yaml` หรือ `compose.pglite.yaml` ให้ใส่ไว้ในไฟล์ `.env` ข้างกันเป็น `THOTH_PUBLIC_URL` และ `THOTH_TRUST_PROXY`
ระบบจะส่งต่อเป็น `PUBLIC_URL` และ `TRUST_PROXY` ให้ ถ้าใช้ `compose.external.yaml` ให้ใส่ใน `server.env` เปลี่ยนค่าแล้วให้รัน
`docker compose up -d` (เติม `-f` ไฟล์ของคุณ) ซึ่งสร้างคอนเทนเนอร์ใหม่ ส่วน `restart` จะยังใช้ค่าเดิม <!-- REVIEW -->

อย่าแก้การผูกพอร์ตที่ `127.0.0.1` ในไฟล์ compose เพื่อให้พร็อกซีเป็นทางเข้าทางเดียว **พร็อกซีต้องจัดการ TLS และเปลี่ยนเส้นทาง
HTTP ธรรมดาไป HTTPS ก่อนส่งต่ออะไรก็ตาม** เพื่อไม่ให้รหัสผ่านหรือรหัสตั้งค่าวิ่งผ่านเครือข่ายแบบไม่เข้ารหัส และต้องเขียนทับ
`X-Real-IP` ด้วยที่อยู่ของผู้ใช้ เพราะเมื่อ `TRUST_PROXY=true` เซิร์ฟเวอร์จะใช้เฮดเดอร์นี้ตามที่ได้รับ <!-- REVIEW -->

การอัปเดตสดใช้ server-sent events ซึ่งเซิร์ฟเวอร์ส่ง `X-Accel-Buffering: no` ให้ nginx อยู่แล้ว
ถ้าใช้ [Caddy](https://caddyserver.com) ซึ่งขอใบรับรองให้เอง เปลี่ยนเส้นทาง HTTP ให้เอง และส่ง `X-Forwarded-Proto` ให้เอง: <!-- REVIEW -->

```caddyfile
thoth.example.org {
	reverse_proxy 127.0.0.1:8080 {
		header_up X-Real-IP {remote_host}
	}
}
```

ถ้าใช้ nginx ต้องเขียนการเปลี่ยนเส้นทางและเฮดเดอร์เอง และเปิดการอัปเดตสดค้างไว้ ให้แทน `https://thoth.example.org` ในบรรทัด
เปลี่ยนเส้นทางด้วยที่อยู่ใน `PUBLIC_URL` ของคุณแบบเขียนเต็ม ใส่พอร์ตด้วยถ้าไม่ใช่ 443 (เช่น `https://thoth.example.org:8443`)
ห้ามใช้ `$host` เพราะจะตัดพอร์ตทิ้ง: <!-- REVIEW -->

```nginx
server {
	listen 80;
	listen [::]:80;
	server_name thoth.example.org;
	return 301 https://thoth.example.org$request_uri;
}

server {
	listen 443 ssl;
	listen [::]:443 ssl;
	server_name thoth.example.org;
	ssl_certificate /etc/letsencrypt/live/thoth.example.org/fullchain.pem;
	ssl_certificate_key /etc/letsencrypt/live/thoth.example.org/privkey.pem;

	location / {
		proxy_pass http://127.0.0.1:8080;
		proxy_set_header Host $http_host;              # the address the browser sent, port included
		proxy_set_header X-Forwarded-Proto https;
		proxy_set_header X-Real-IP $remote_addr;       # the client, not a value the client sent
		proxy_buffering off;
		proxy_read_timeout 1h;
	}
}
```

**การเปลี่ยน `PUBLIC_URL` ทำให้บางคนต้องลงชื่อเข้าใช้ใหม่** การลงชื่อเข้าใช้แต่ละครั้งจำที่อยู่ที่ใช้ตอนนั้นไว้ แอปเดสก์ท็อปที่ลงชื่อเข้าใช้
ที่ `PUBLIC_URL` เดิมจะตามไปใช้ค่าใหม่ ส่วนแอปที่ลงชื่อเข้าใช้ที่ `http://127.0.0.1:...` ก่อนคุณตั้ง `PUBLIC_URL` ต้องลงชื่อเข้าใช้ใหม่
ถ้าเอา `PUBLIC_URL` ออก แอปที่ลงชื่อเข้าใช้ที่ค่าเดิมต้องลงชื่อเข้าใช้ใหม่ที่ `http://127.0.0.1:<port>` โทเคนส่วนตัวยังใช้ได้ทุกกรณี
ถ้าไม่มี `PUBLIC_URL` จะมีแค่การลงชื่อเข้าใช้ด้วยชื่อผู้ใช้และรหัสผ่าน และใช้ได้เฉพาะบนเครื่องที่รันเซิร์ฟเวอร์ ส่วน Google, GitHub และ
OIDC ต้องมีค่านี้ <!-- REVIEW -->

## หน้าผู้ดูแล

`/admin` คือหน้าสำหรับผู้ดูแลเซิร์ฟเวอร์ จัดการผู้ใช้ (สร้าง ปิดใช้งาน ลบ ตั้งเป็นผู้ดูแล) เวิร์กสเปซ โทเคน ขีดจำกัดที่มีผลทันทีโดยไม่ต้อง
รีสตาร์ต ฟีดแบ็ก งานดูแลรายวัน และการสำรองข้อมูล การเป็นผู้ดูแลเซิร์ฟเวอร์ไม่ได้ทำให้เห็นเนื้อหาในเวิร์กสเปซ และหน้านี้ไม่แสดงข้อความในหน้า
หรือไฟล์แนบเลย มีข้อยกเว้นสองข้อ: ไฟล์สำรองมีทุกเวิร์กสเปซ และผู้ดูแลสร้างโทเคนให้บัญชีอื่นได้ ซึ่งโทเคนนั้นอ่านได้ทุกอย่างที่บัญชีนั้นอ่านได้
หน้านี้จึงเตือนเรื่องโทเคนไว้ และบันทึก audit ทุกครั้งที่ดาวน์โหลดไฟล์สำรอง และว่าผู้ดูแลคนไหนสร้างโทเคนให้ใคร <!-- REVIEW -->

เปิดไว้เป็นค่าเริ่มต้น ถ้าจะปิด ให้ตั้ง `ADMIN_PAGE=off` ในค่าตั้งของเซิร์ฟเวอร์: ถ้าใช้ `compose.yaml` หรือ `compose.pglite.yaml`
ให้ตั้ง `THOTH_ADMIN_PAGE=off` ใน `.env` ถ้าใช้ `compose.external.yaml` ให้ตั้ง `ADMIN_PAGE=off` ใน `server.env` แล้วรัน
`docker compose up -d` (เติม `-f` ไฟล์ของคุณ) จากนั้นทุกที่อยู่ใต้ `/admin` จะตอบ 404 ถ้าอยู่หลังพร็อกซี ให้ตั้ง `PUBLIC_URL` (ดูหัวข้อ
HTTPS) ผ่าน HTTP ธรรมดา หน้านี้ใช้ได้เฉพาะที่ `127.0.0.1` หรือ `localhost` จากที่อยู่อื่นจะขอให้ใช้ HTTPS <!-- REVIEW -->

**ผู้ดูแลคนแรก** ทำได้หลายทาง:

- **รหัสตั้งค่า** หรือ **`ADMIN_PASSWORD`**: ดู[ลงชื่อเข้าใช้ครั้งแรก](#ลงชื่อเข้าใช้ครั้งแรก) หน้าตั้งค่าใช้ได้ผ่าน HTTPS
  หลังพร็อกซี TLS ที่ตั้ง `TRUST_PROXY=true` หรือผ่าน HTTP ธรรมดาเฉพาะที่ `127.0.0.1` หรือ `localhost` เมื่อไม่ได้ตั้ง `PUBLIC_URL`
  ที่อื่นให้ใช้ `ADMIN_PASSWORD` หรือ CLI <!-- REVIEW -->
- **CLI** ถ้าใช้ PostgreSQL: `docker compose exec server node src/cli.ts make-admin --user <user-id>` ถ้าใช้ PGlite
  ให้หยุดเซิร์ฟเวอร์ก่อน แล้วรัน `docker compose -f compose.pglite.yaml run --rm server node src/cli.ts make-admin --user <user-id>`
  และ `up -d` <!-- REVIEW -->
  `remove-admin` ใช้ถอนสิทธิ์ ผู้ดูแลคนสุดท้ายถอนไม่ได้ บนโฮสต์แบบ serverless ไม่มีรหัสตั้งค่า จึงต้องใช้ CLI หรือ `ADMIN_PASSWORD` <!-- REVIEW -->

**อัปเกรดเซิร์ฟเวอร์ที่ยังไม่มีผู้ดูแล:** ตั้งแต่รุ่นนี้หน้าผู้ดูแลเปิดเป็นค่าเริ่มต้น ครั้งแรกที่เริ่มหลังอัปเกรด เซิร์ฟเวอร์จะเขียนรหัสตั้งค่าลงล็อก
และใครที่อ่านล็อกนั้นได้ก็ตั้งบัญชีไหนเป็นผู้ดูแลเซิร์ฟเวอร์ได้ภายในหนึ่งชั่วโมง ก่อนอัปเกรด ให้ตั้งบัญชีของคุณเป็นผู้ดูแลด้วย `make-admin` (ด้านบน)
หรือตั้ง `ADMIN_PAGE=off` ไว้ก่อน แล้วค่อยเปิดหลังจากนั้น <!-- REVIEW -->

ลงชื่อเข้าใช้ที่ `https://<เซิร์ฟเวอร์ของคุณ>/admin` ด้วยชื่อผู้ใช้และรหัสผ่าน ผู้ให้บริการลงชื่อเข้าใช้ หรือวางโทเคนเข้าถึงส่วนตัว (personal access token ส่วนโทเคนของเซสชันที่ลงชื่อเข้าใช้จะใช้ไม่ได้) เซสชันผู้ดูแลอยู่ได้หนึ่งชั่วโมง
และเก็บในเบราว์เซอร์เป็นคุกกี้เท่านั้น <!-- REVIEW -->

## งานดูแลรายวัน

ลบเวอร์ชันเก่าของหน้า (เฉพาะเมื่อตั้ง `REVISION_RETENTION_DAYS`) ลบเวิร์กสเปซที่ถูกลบไปแล้วเกิน 30 วัน ลบบัญชีที่ไม่ได้ลงชื่อเข้าใช้ครบ `INACTIVE_ACCOUNT_DAYS` วันพร้อมเวิร์กสเปซที่บัญชีนั้นเป็นเจ้าของเพียงผู้เดียว (เฉพาะเมื่อตั้งค่า ปกติปิดอยู่) ลบข้อเสนอแนะที่เก่ากว่า 90 วัน และล้างข้อมูลการลงชื่อเข้าใช้และการจำกัดอัตราที่หมดอายุ ไม่มีอะไรรันให้อัตโนมัติ ให้ตั้งเวลารันทุกวัน เช่นด้วย cron: <!-- REVIEW -->

```sh
# PostgreSQL: รันข้างเซิร์ฟเวอร์ที่ทำงานอยู่ได้
15 3 * * *  cd /srv/thoth && docker compose exec -T server node src/cli.ts maintenance
```

ถ้าใช้ PGlite CLI จะเปิดโฟลเดอร์ไม่ได้ระหว่างที่เซิร์ฟเวอร์รัน ให้กดจากหน้าผู้ดูแลแทน (**Maintenance → Run maintenance**)
หรือหยุดเซิร์ฟเวอร์ก่อนรัน:

```sh
15 3 * * *  cd /srv/thoth && docker compose -f compose.pglite.yaml stop server && docker compose -f compose.pglite.yaml run --rm -T server node src/cli.ts maintenance; docker compose -f compose.pglite.yaml up -d
```

## สำรองข้อมูล

ข้อมูลอยู่สองที่: ฐานข้อมูล และ volume `blobs` (ไฟล์แนบ ไม่ใช้ถ้าตั้ง `BLOB_STORE=postgres`)

ไฟล์สำรองมีทุกเวิร์กสเปซ จึงต้องเก็บให้ปลอดภัยเท่ากับตัวเซิร์ฟเวอร์ คำสั่งด้านล่างทำให้มีแค่คุณที่อ่านได้ (`umask 077`) และเขียนแต่ละรอบลง
โฟลเดอร์ของตัวเอง ซึ่งจะได้ชื่อจริงเมื่อทุกส่วนครบแล้วเท่านั้น <!-- REVIEW -->

```sh
# สำรอง (แบบที่ 1 ถ้าใช้ฐานข้อมูลของคุณเอง ใช้ระบบสำรองของผู้ให้บริการ หรือ pg_dump กับฐานข้อมูลนั้น)
umask 077; b=thoth-$(date +%F-%H%M%S); mkdir "$b.partial"
docker compose exec -T postgres pg_dump -U thoth -Fc thoth > "$b.partial/thoth.dump" &&
docker compose exec -T server tar -C /data -cz blobs > "$b.partial/blobs.tar.gz" &&
mv "$b.partial" "$b"

# กู้คืนลงเครื่องที่ติดตั้งใหม่ ก่อนที่ใครจะเริ่มใช้ (b= โฟลเดอร์สำรอง)
docker compose up -d postgres
docker compose exec -T postgres pg_restore -U thoth -d thoth --clean --if-exists < "$b/thoth.dump"
docker compose up -d server
docker compose exec -T server tar -C /data -xz < "$b/blobs.tar.gz"
```

ไฟล์แนบเก็บตามค่าแฮชของเนื้อหา ดังนั้นถ้าสำรองไฟล์แนบหลังสำรองฐานข้อมูล จะได้ครบเสมอ

**ถ้าใช้ PGlite** (`compose.pglite.yaml`) ไฟล์สำรองคือไฟล์ `.tar.gz` ไฟล์เดียวที่มีทั้งฐานข้อมูลและไฟล์แนบทุกไฟล์ วิธีที่ง่ายที่สุดคือกด
**Backup → Download backup** ในหน้าผู้ดูแลระหว่างที่เซิร์ฟเวอร์รันอยู่ ถ้าเซสชันผู้ดูแลเปิดมาเกิน 5 นาที หน้าจะขอให้ลงชื่อเข้าใช้อีกครั้ง
และระหว่างที่เขียนส่วนฐานข้อมูล การแก้ไขบนเซิร์ฟเวอร์จะรอสักไม่กี่วินาที เซิร์ฟเวอร์ถือส่วนฐานข้อมูลไว้ในหน่วยความจำจนดาวน์โหลดเสร็จ
จึงต้องมีหน่วยความจำว่างประมาณสองเท่าของขนาดโฟลเดอร์ข้อมูล (`docker compose -f compose.pglite.yaml exec server du -sh /data/db`) และสำรองได้ทีละครั้ง
ครั้งที่สองจะถูกปฏิเสธจนกว่าครั้งแรกจะเสร็จ การกู้คืนก็ต้องใช้หน่วยความจำเท่ากัน ถ้าไฟล์แนบที่ฐานข้อมูลอ้างถึงหายไปจากโฟลเดอร์ไฟล์แนบ
การสำรองจะล้มเหลว แทนที่จะได้ไฟล์ที่ขาดบางส่วน ถ้าจะใช้กับสคริปต์หรือ cron ให้ใช้ CLI ซึ่งเขียนไฟล์แบบเดียวกัน
ต้องหยุดเซิร์ฟเวอร์ก่อน เพราะโฟลเดอร์ถูกล็อกระหว่างที่เซิร์ฟเวอร์รัน ไฟล์ถูกเขียนในคอนเทนเนอร์ชั่วคราวแล้วส่งออกมา จึงไม่มีอะไรค้างใน volume: <!-- REVIEW -->

```sh
umask 077; f=thoth-$(date +%F-%H%M%S).tar.gz
docker compose -f compose.pglite.yaml stop server
docker compose -f compose.pglite.yaml run --rm -T server sh -c 'node src/cli.ts backup --out /tmp/backup.tar.gz >&2 && cat /tmp/backup.tar.gz' > "$f.partial" &&
mv "$f.partial" "$f"
docker compose -f compose.pglite.yaml up -d
```

ดูให้แน่ว่ามี `$f` (ไม่ใช่ `$f.partial`) ก่อนจะนับว่าสำรองแล้ว การกู้คืนให้ส่งไฟล์เข้าคอนเทนเนอร์ชั่วคราว ซึ่งจะแตกฐานข้อมูลและไฟล์แนบ
ลงโฟลเดอร์ใหม่ ตรวจ (ไฟล์แนบทุกไฟล์ที่ฐานข้อมูลอ้างถึงต้องอยู่ในไฟล์สำรอง) แล้วจึงสลับเข้าไป ใช้กับเครื่องที่ติดตั้งใหม่ได้ด้วย: สร้าง volume
ด้วย `up -d` หนึ่งครั้ง แล้วหยุดก่อน <!-- REVIEW -->

```sh
f=thoth-2026-12-16-031500.tar.gz        # the backup file
docker compose -f compose.pglite.yaml stop server &&
docker compose -f compose.pglite.yaml run --rm -T server sh -ec '
  for d in db-old blobs-old db-new blobs-new; do if [ -e /data/$d ]; then echo "/data/$d is left from an earlier restore; see the guide" >&2; exit 1; fi; done
  cat > /tmp/backup.tar.gz
  node src/cli.ts restore --from /tmp/backup.tar.gz --into /data/db-new --blobs-into /data/blobs-new
  touch /data/db-new/.thoth-restore-incomplete
  mkdir -p /data/db /data/blobs
  # The swap: the old folders aside, then the new ones in. If a step fails, every move done is put back.
  if mv -T /data/db /data/db-old && mv -T /data/blobs /data/blobs-old && mv -T /data/db-new /data/db && mv -T /data/blobs-new /data/blobs; then
    rm /data/db/.thoth-restore-incomplete
  else
    echo "the swap failed; putting back what it moved" >&2
    [ -e /data/blobs-new ] || mv -T /data/blobs /data/blobs-new || echo "put back by hand: mv /data/blobs /data/blobs-new" >&2
    [ -e /data/db-new ] || mv -T /data/db /data/db-new || echo "put back by hand: mv /data/db /data/db-new" >&2
    [ ! -e /data/blobs-old ] || mv -T /data/blobs-old /data/blobs || echo "put back by hand: mv /data/blobs-old /data/blobs" >&2
    [ ! -e /data/db-old ] || mv -T /data/db-old /data/db || echo "put back by hand: mv /data/db-old /data/db" >&2
    exit 1
  fi' < "$f" &&
docker compose -f compose.pglite.yaml up -d
```

`restore` ไม่รับไฟล์สำรองที่เสียหรือไม่ครบ และไม่เขียนลงโฟลเดอร์ที่มีของอยู่แล้ว ถ้าล้มเหลวจะไม่ทิ้งอะไรค้างไว้ ทุกขั้นตอนที่ล้มเหลวจะหยุดคำสั่งก่อนการสลับ
และไม่มีอะไรเริ่มเซิร์ฟเวอร์ให้เอง: อ่านข้อความผิดพลาดก่อน แล้วเริ่มด้วย `docker compose -f compose.pglite.yaml up -d` ถ้าการสลับเองล้มเหลว
จะย้ายทุกโฟลเดอร์ที่ย้ายไปแล้วกลับที่เดิม โดยลองทุกโฟลเดอร์แม้บางโฟลเดอร์จะย้ายไม่สำเร็จ และพิมพ์ `put back by hand: mv …` สำหรับโฟลเดอร์ที่ย้ายกลับไม่ได้
ให้ย้ายตามนั้นเอง (ในคอนเทนเนอร์ชั่วคราว: `docker compose -f compose.pglite.yaml run --rm server sh`) ก่อนเริ่มเซิร์ฟเวอร์ จนกว่าการสลับจะเสร็จ
โฟลเดอร์ฐานข้อมูลใหม่จะมีไฟล์ `.thoth-restore-incomplete` อยู่ และเซิร์ฟเวอร์จะไม่ยอมเริ่มบนโฟลเดอร์ที่มีไฟล์นี้ พร้อมข้อความบอกเหตุผล
การกู้คืนที่ถูกตัดกลางทาง (เครื่องดับระหว่างทาง) จึงไม่มีวันเริ่มด้วยข้อมูลที่กู้มาครึ่งเดียว ถ้าไม่มี `/data/db` อย่าเริ่มเซิร์ฟเวอร์
(มันจะสร้างฐานข้อมูลใหม่ที่ว่างเปล่าตรงนั้น): ย้าย `/data/db-old` กลับก่อน <!-- REVIEW -->

คำสั่งจะหยุดด้วยถ้ายังมี `db-old`, `blobs-old`, `db-new` หรือ `blobs-new` จากการกู้คืนครั้งก่อน ถ้ากู้คืนสำเร็จ ให้ลบโฟลเดอร์เก่าเมื่อเซิร์ฟเวอร์ที่กู้คืนแล้วใช้งานได้:
`docker compose -f compose.pglite.yaml exec server sh -c 'rm -r /data/db-old /data/blobs-old'` ถ้าการสลับถูกย้ายกลับแล้ว
`db-new` และ `blobs-new` คือสำเนาที่กู้คืนมา ให้ลบทิ้งก่อนลองใหม่ <!-- REVIEW -->

ไฟล์สำรองจาก 0.17.0 เป็นโฟลเดอร์ที่มีสองไฟล์ คือ `db.tar.gz` และ `blobs.tar.gz` ให้ส่งทั้งสองไฟล์เข้าคอนเทนเนอร์ชั่วคราวเป็น tar เดียว
`restore` จะอ่านฐานข้อมูล (ไม่ต้องใส่ `--blobs-into`) แล้วแตกไฟล์แนบไว้ข้างกัน: <!-- REVIEW -->

```sh
b=thoth-2026-12-01-031500                # the 0.17.0 backup folder
docker compose -f compose.pglite.yaml stop server &&
tar -C "$b" -c db.tar.gz blobs.tar.gz | docker compose -f compose.pglite.yaml run --rm -T server sh -ec '
  for d in db-old blobs-old db-new blobs-new; do if [ -e /data/$d ]; then echo "/data/$d is left from an earlier restore; see the guide" >&2; exit 1; fi; done
  mkdir /tmp/old
  tar -C /tmp/old -x
  node src/cli.ts restore --from /tmp/old/db.tar.gz --into /data/db-new
  mkdir /data/blobs-new
  tar -C /data/blobs-new -xzf /tmp/old/blobs.tar.gz
  touch /data/db-new/.thoth-restore-incomplete
  mkdir -p /data/db /data/blobs
  # The swap: the old folders aside, then the new ones in. If a step fails, every move done is put back.
  if mv -T /data/db /data/db-old && mv -T /data/blobs /data/blobs-old && mv -T /data/db-new /data/db && mv -T /data/blobs-new /data/blobs; then
    rm /data/db/.thoth-restore-incomplete
  else
    echo "the swap failed; putting back what it moved" >&2
    [ -e /data/blobs-new ] || mv -T /data/blobs /data/blobs-new || echo "put back by hand: mv /data/blobs /data/blobs-new" >&2
    [ -e /data/db-new ] || mv -T /data/db /data/db-new || echo "put back by hand: mv /data/db /data/db-new" >&2
    [ ! -e /data/blobs-old ] || mv -T /data/blobs-old /data/blobs || echo "put back by hand: mv /data/blobs-old /data/blobs" >&2
    [ ! -e /data/db-old ] || mv -T /data/db-old /data/db || echo "put back by hand: mv /data/db-old /data/db" >&2
    exit 1
  fi' &&
docker compose -f compose.pglite.yaml up -d
```

## อัปเกรด

อ่าน[ประวัติเวอร์ชัน](../../CHANGELOG.th.md) สำรองข้อมูล แล้วรันกับไฟล์ compose ของคุณ:

```sh
docker compose -f compose.pglite.yaml pull && docker compose -f compose.pglite.yaml up -d    # or compose.yaml, compose.external.yaml
```

เซิร์ฟเวอร์จะ migrate ฐานข้อมูลให้ตอนเริ่ม (ทุก migration จนถึงตอนนี้เป็นแบบเพิ่มอย่างเดียว) ถ้าตั้ง `MIGRATE_ON_START=false`
ให้รัน `migrate` ด้วย URL ตรงก่อน (ดูแบบที่ 2) ถ้าล็อก `THOTH_VERSION` ไว้ เวอร์ชันจะขยับก็ต่อเมื่อคุณเปลี่ยนค่าเอง

**ถ้ามีเซิร์ฟเวอร์มากกว่าหนึ่งตัว** (เฉพาะ PostgreSQL) ตัวที่ยังเป็นเวอร์ชันเก่าไม่รู้จักกฎใหม่ เช่น บัญชีที่ผู้ดูแลปิดใช้งานแล้วอาจยังใช้โทเคน
กับตัวเก่าได้ จึงให้ทำตามลำดับนี้:

1. สำรองข้อมูล
2. migrate หนึ่งครั้งด้วยอิมเมจใหม่และ URL ตรง ตัวเก่ายังให้บริการต่อได้ เพราะ migration เป็นแบบเพิ่มอย่างเดียว
3. เปลี่ยน**ทุกตัว**เป็นเวอร์ชันใหม่ ถ้าไม่อยากให้ตัวเก่าให้บริการแม้ช่วงสั้น ๆ ภายใต้กฎใหม่ ให้เอาทุกตัวออกจาก load balancer ก่อน
   และยอมให้ระบบหยุดสั้น ๆ
4. จากนั้นจึงเริ่มใช้สิ่งที่เวอร์ชันนั้นเพิ่มมา และส่งผู้ใช้ไปยังตัวใหม่ <!-- REVIEW -->

บางเวอร์ชันต้องรันคำสั่งเพิ่มหนึ่งครั้งหลัง migrate ถ้าต้องรัน `migrate` จะแจ้งให้ทราบ ตั้งแต่ 0.7.0 คำสั่ง
`node src/cli.ts backfill-tags` จะเติมแท็กและวันที่ให้หน้าที่เขียนไว้ก่อนหน้านั้น เพื่อให้แสดงในไทม์ไลน์ของเวิร์กสเปซ
(`docker compose exec server node src/cli.ts backfill-tags` รันซ้ำได้ และรันระหว่างที่เซิร์ฟเวอร์ทำงานอยู่ได้)
หลังอัปเดตเป็น 0.20.0 ให้รันอีกหนึ่งครั้ง เพราะก่อนหน้านั้นแท็กภาษาไทยถูกตัดสั้น คำสั่งนี้จะอ่านแท็กใหม่ให้ครบ
ตั้งแต่ 0.19.0 คำสั่ง `node src/cli.ts backfill-title-keys` ช่วยให้การค้นหาใช้ดัชนีหาหน้าเก่าที่ชื่อตรงกับคำค้นได้ ถ้าไม่รันก็ยังค้นเจอ
แต่จะช้าลงในเวิร์กสเปซขนาดใหญ่ (รันซ้ำและรันระหว่างที่เซิร์ฟเวอร์ทำงานอยู่ได้เช่นกัน ถ้ามีเซิร์ฟเวอร์หลายตัว ให้รันอีกครั้งหลังหยุดตัวเก่าตัวสุดท้าย)
migration ของเวอร์ชันนี้สร้างดัชนีใหม่ การบันทึกหน้าจึงต้องรอระหว่างสร้าง (ไม่กี่วินาที)

ถ้าใช้ PGlite ให้รัน `backfill-title-keys` หนึ่งครั้งถ้ามีหน้าจากก่อน 0.19.0 และรัน `backfill-tags` หนึ่งครั้งถ้ามีหน้าที่ใช้แท็กภาษาไทยจากก่อน 0.20.0 โดยต้องหยุดเซิร์ฟเวอร์ก่อน
เพราะเปิดโฟลเดอร์ฐานข้อมูลได้ทีละโปรเซส:

```sh
docker compose -f compose.pglite.yaml stop server
docker compose -f compose.pglite.yaml run --rm server node src/cli.ts backfill-title-keys   # หรือ backfill-tags
docker compose -f compose.pglite.yaml up -d
```

**การลงชื่อเข้าใช้ด้วยชื่อผู้ใช้และรหัสผ่านบนเซิร์ฟเวอร์ที่มีอยู่แล้ว** แอปเดสก์ท็อปจำตัวเลือกการลงชื่อเข้าใช้ที่เห็นตอนเพิ่มเซิร์ฟเวอร์
ถ้าเซิร์ฟเวอร์เคยใช้แต่โทเคน และอยากเห็นปุ่ม **Sign in** ให้ลบเซิร์ฟเวอร์ใน **Settings → Servers** แล้วเพิ่มใหม่ การอัปเกรดไม่เปลี่ยนอะไร
ให้ใครจนกว่าผู้ดูแลจะสร้างบัญชีแบบรหัสผ่าน <!-- REVIEW -->

## เว็บแอปสำหรับเซิร์ฟเวอร์ของคุณ

เว็บแอปบน thothnotes.com ใช้ได้กับเซิร์ฟเวอร์ทดลองเท่านั้น ถ้าจะมีเว็บแอปสำหรับเซิร์ฟเวอร์ของคุณ ให้ build ด้วยที่อยู่เซิร์ฟเวอร์
แล้วให้บริการ `apps/web/dist` ที่ `/app/` บนเว็บของคุณ:

```sh
VITE_DEFAULT_SERVER=https://thoth.example.org pnpm --filter @thoth/web build
```

จากนั้นตั้ง `WEB_REDIRECT_URIS=https://<เว็บของคุณ>/app/callback` และ `CORS_ORIGINS=https://<เว็บของคุณ>` บนเซิร์ฟเวอร์

## ความปลอดภัย

- `server.env` และ `.env` มีข้อมูลลับ ให้ตั้งเป็น `chmod 600` และอย่าใส่ใน git (repository นี้ไม่รวม `server.env` อยู่แล้ว)
- ไฟล์ compose เปิดเซิร์ฟเวอร์ไว้ที่ `127.0.0.1` เท่านั้น และไม่เปิด PostgreSQL ที่มากับมาออกไปข้างนอกเลย
- คอนเทนเนอร์รันด้วยผู้ใช้ `node` ที่ไม่มีสิทธิ์พิเศษ
- ถ้าพบปัญหาด้านความปลอดภัย ให้อีเมลไปที่ security@thothnotes.com ([`SECURITY.md`](../../SECURITY.md)) อย่าเปิด issue
