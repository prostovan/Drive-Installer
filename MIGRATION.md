# Перенос проекта на другой аккаунт Replit

## Что уже сохранено в проекте (поедет вместе с архивом)

- `scripts/data-export/db.json` — **полный снимок базы данных** (все 23 таблицы: пользователи, чаты, сообщения, реакции, истории, звонки, контакты и т.д.).
- `scripts/data-export/storage/` — **все файлы из Object Storage** (фото профиля, аватары, голосовые, видео, вложения сообщений).
- `scripts/data-export/storage-manifest.json` — манифест файлов (имя, размер, MIME).
- Весь исходный код в `artifacts/` и `lib/`.

## Что нужно будет настроить на новом аккаунте вручную

### 1. Установить зависимости

```bash
pnpm install
```

### 2. Создать новые ресурсы Replit

- Новую базу **PostgreSQL** (вкладка Database) — Replit автоматически подставит `DATABASE_URL`.
- Новый бакет **Object Storage** — Replit автоматически подставит `DEFAULT_OBJECT_STORAGE_BUCKET_ID`, `PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS`.

### 3. Прописать секреты (Secrets)

Эти переменные **не переносятся** автоматически — задайте их заново:

| Переменная | Что это |
|---|---|
| `SESSION_SECRET` | случайная длинная строка для подписи сессий |
| `ADMIN_USER_ID` | id пользователя-администратора |
| `CONNECT_BOT_USER_ID` | id системного бота |
| `SUPPORT_BOT_USER_ID` | id бота поддержки |
| `HOMISCR_USER_ID` | id служебного пользователя |
| `RESEND_API_KEY` | ключ для отправки email через Resend |
| `RESEND_FROM_EMAIL` | адрес отправителя email |
| `EXPO_ACCESS_TOKEN` | токен Expo для пуш-уведомлений |
| `EXPO_PUBLIC_FIREBASE_API_KEY` | Firebase для мобильного клиента |
| `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` | Firebase |
| `EXPO_PUBLIC_FIREBASE_PROJECT_ID` | Firebase |
| `AI_INTEGRATIONS_OPENAI_API_KEY` | OpenAI (через интеграцию Replit) |
| `AI_INTEGRATIONS_OPENAI_BASE_URL` | OpenAI base URL (через интеграцию Replit) |

`DATABASE_URL`, `DEFAULT_OBJECT_STORAGE_BUCKET_ID`, `PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS` появятся сами после создания БД и бакета.

### 4. Восстановить базу данных

```bash
pnpm run import-db
```

Загружает все 23 таблицы из `scripts/data-export/db.json`.

### 5. Загрузить файлы в Object Storage

```bash
pnpm run upload-storage
```

Заливает все 565 файлов из `scripts/data-export/storage/` в новый бакет, сохраняя те же пути (`.private/...`, `public/...`).

### 6. Запустить приложение

Workflow-ы стартуют автоматически. Если нужно — `pnpm install` и перезапуск.

---

## Если нужно ещё раз сделать свежий бэкап на этом аккаунте

```bash
pnpm run export-db        # обновит scripts/data-export/db.json
pnpm run download-storage # обновит scripts/data-export/storage/
```
