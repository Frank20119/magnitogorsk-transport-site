# TGMINIAPP

Мини-приложение и отдельная статическая карта транспорта Магнитогорска.

## Транспортная карта

Файлы сайта лежат в `site/`. Это отдельная рабочая версия с Leaflet-картой, реальными остановками, расписанием и онлайн-транспортом через SmartTransport API.

Публичная версия сейчас загружена в Yandex Cloud Object Storage:

`https://magnitogorsk-transport-359ppqgae2q9.website.yandexcloud.net`

## Деплой в Yandex Cloud

CLI Yandex Cloud должен быть установлен и авторизован.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-yandex-site.ps1 -Bucket magnitogorsk-transport-359ppqgae2q9
```

Скрипт загружает только папку `site/`, поэтому локальные конфиги и токены не попадают в бакет.

## Локальный конфиг

`config.json` не хранится в Git. Для локальной настройки скопируйте `config.example.json` в `config.json` и заполните свои значения.
