"""Refresh Russian MITRE reference text using the public Argos en→ru model."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re

DATA = Path(__file__).resolve().parents[1] / "data"
TARGET = DATA / "mitre-ru.json.gz"
FORMAT = "playnarium-mitre-ru@1"
PROTECTED = re.compile(
    r"<code\b[^>]*>[\s\S]*?</code>|\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\r\n]+\x60"
    r"|\(Citation: [^\r\n]*?\)(?=\s|[().,;:]|$)|!?\[[^\]\r\n]*\]\(\S*?\)"
    r"|https?://[^\s<>()]+|</?[A-Za-z][\w:-]*(?:\s[^<>]*)?/?>|&(?:#x?[0-9a-fA-F]+|[A-Za-z]+);"
    r"|\b(?:PowerShell|Windows|Microsoft|Active Directory|Linux|macOS|Unix|Android|Office 365"
    r"|MITRE ATT&CK|D3FEND|Microsoft Entra ID|Microsoft 365|AWS|Azure|Google Cloud|Docker|Kubernetes)\b"
    r"|\b[A-Z][A-Z0-9]+(?:[-.][A-Z0-9]+)*\b|\b0x[0-9a-fA-F]+\b"
    r"|\b[\w.-]+\.(?:exe|dll|ps1|lnk|vbs|bat|sys|jar|zip|msi|sh|json|xml)\b",
)
PLACEHOLDER = re.compile(r"__9\d{3}__")
BREAK = re.compile(r"(\r?\n+|(?<=[.!?]) +(?=[A-Z]))")
LIST_PREFIX = re.compile(r"^(\s*(?:(?:[-*+] |#{1,6} |\d+\. ))?)")
GLOSSARY = {
    "Reconnaissance": "Разведка",
    "Resource Development": "Подготовка ресурсов",
    "Initial Access": "Первоначальный доступ",
    "Execution": "Выполнение",
    "Persistence": "Закрепление",
    "Privilege Escalation": "Повышение привилегий",
    "Defense Evasion": "Обход средств защиты",
    "Stealth": "Скрытность",
    "Defense Impairment": "Нарушение работы средств защиты",
    "Credential Access": "Доступ к учётным данным",
    "Discovery": "Исследование среды",
    "Lateral Movement": "Горизонтальное перемещение",
    "Collection": "Сбор данных",
    "Command and Control": "Управление и контроль",
    "Exfiltration": "Вывод данных",
    "Impact": "Воздействие",
    "Network Share Discovery": "Обнаружение общих сетевых ресурсов",
    "Network Service Discovery": "Обнаружение сетевых служб",
    "Network Intrusion Prevention": "Предотвращение сетевых вторжений",
    "Operating System Configuration": "Настройка операционной системы",
    "Account Use Policies": "Политики использования учётных записей",
    "Multi-factor Authentication": "Многофакторная аутентификация",
    "Password Guessing": "Подбор пароля",
    "Password Spraying": "Подбор паролей по множеству учётных записей",
    "Password Policies": "Политики паролей",
    "Brute Force": "Перебор учётных данных",
    "Application Isolation and Sandboxing": "Изоляция приложений и песочница",
    "Application Developer Guidance": "Рекомендации разработчикам приложений",
    "Audit": "Аудит",
    "Antivirus/Antimalware": "Антивирус и защита от вредоносного ПО",
    "Behavior Prevention on Endpoint": "Блокировка нежелательного поведения на конечном узле",
    "Boot Integrity": "Целостность загрузки",
    "Code Signing": "Подпись кода",
    "Credential Access Protection": "Защита доступа к учётным данным",
    "Data Backup": "Резервное копирование данных",
    "Data Loss Prevention": "Предотвращение утечек данных",
    "Disable or Remove Feature or Program": "Отключение или удаление функции либо программы",
    "Encrypt Sensitive Information": "Шифрование конфиденциальной информации",
    "Environment Variable Permissions": "Права доступа к переменным окружения",
    "Execution Prevention": "Предотвращение выполнения",
    "Exploit Protection": "Защита от эксплуатации уязвимостей",
    "Filter Network Traffic": "Фильтрация сетевого трафика",
    "Limit Access to Resource Over Network": "Ограничение сетевого доступа к ресурсам",
    "Limit Hardware Installation": "Ограничение установки оборудования",
    "Limit Software Installation": "Ограничение установки программного обеспечения",
    "Network Segmentation": "Сегментация сети",
    "Privileged Account Management": "Управление привилегированными учётными записями",
    "Remote Data Storage": "Удалённое хранение данных",
    "Restrict File and Directory Permissions": "Ограничение прав доступа к файлам и каталогам",
    "Restrict Library Loading": "Ограничение загрузки библиотек",
    "Restrict Registry Permissions": "Ограничение прав доступа к реестру",
    "Restrict Web-Based Content": "Ограничение веб-контента",
    "Software Configuration": "Настройка программного обеспечения",
    "SSL/TLS Inspection": "Инспектирование SSL/TLS",
    "Threat Intelligence Program": "Программа анализа киберугроз",
    "Update Software": "Обновление программного обеспечения",
    "User Account Control": "Контроль учётных записей пользователей",
    "User Account Management": "Управление учётными записями",
    "User Training": "Обучение пользователей",
    "Vulnerability Scanning": "Сканирование на уязвимости",
}
DESCRIPTIONS = {
    "Use intrusion detection signatures to block traffic at network boundaries.":
        "Используйте сигнатуры обнаружения вторжений для блокировки трафика на границах сети.",
    "Requiring proof of two or more pieces of evidence in order to authenticate a user.":
        "Для аутентификации пользователя требуется подтверждение с помощью двух или более факторов.",
}


def load(path):
    with gzip.open(path, "rt", encoding="utf-8") as file:
        return json.load(file)


def records():
    attack = load(DATA / "enterprise-attack.json.gz")
    d3fend = load(DATA / "d3fend.json.gz")
    return {row["id"]: (row["name"], row["description"]) for row in [
        *attack["entries"], *attack["mitigations"], *d3fend["entries"]
    ]}


def digest(name, description):
    return hashlib.sha256((name + "\0" + description).encode()).hexdigest()


def split(value):
    secured = []

    def protect(match):
        number = len(secured)
        secured.append(match[0])
        return f"__{9000 + number}__"

    masked = PROTECTED.sub(protect, value)
    return BREAK.split(masked), secured


def protect_only(text):
    return not re.search(r"[A-Za-z]", PLACEHOLDER.sub("", text))


def restore(value, secured):
    return PLACEHOLDER.sub(lambda token: secured[int(token[0][2:-2]) - 9000], value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, help="Directory containing the Argos model and SentencePiece data")
    parser.add_argument("--check", action="store_true", help="Check coverage without using the model")
    args = parser.parse_args()
    previous = load(TARGET) if TARGET.exists() else {}
    available = previous.get("entries", {}) if previous.get("format") == FORMAT else {}
    source = records()
    matches = {}
    missing = []
    for key, (name, description) in source.items():
        hashed = digest(name, description)
        if available.get(key, [""])[0] == hashed:
            matches[key] = available[key]
        else:
            missing.append((key, hashed, name, description))
    print(f"Русский справочник MITRE: {len(matches)}/{len(source)}, обновить: {len(missing)}", flush=True)
    if not missing or args.check:
        return int(bool(missing))
    if not args.model:
        parser.error("Для обновления переводов укажите --model.")

    import ctranslate2 as ct
    import sentencepiece as spm

    tokenizer = spm.SentencePieceProcessor(model_file=str(args.model / "sentencepiece.model"))
    threads = min(8, os.cpu_count() or 1)
    translator = ct.Translator(str(args.model / "model"), compute_type="int8", inter_threads=2, intra_threads=max(1, threads // 2))
    prepared = {}
    all_parts = set()

    def prepare(text):
        if text in prepared:
            return
        parts, secured = split(text)
        pieces = []
        for part in parts:
            prefix = LIST_PREFIX.match(part)[0]
            body = part[len(prefix):].rstrip()
            suffix = part[len(prefix) + len(body):]
            if body and not protect_only(body):
                pieces.append((prefix, body, suffix))
                all_parts.add(body)
            else:
                pieces.append((part, "", ""))
        prepared[text] = (pieces, secured)

    for _, _, name, description in missing:
        if name not in GLOSSARY:
            prepare(name)
        if description and description not in DESCRIPTIONS:
            prepare(description)

    def translate(parts):
        encoded = [(text, tokenizer.encode(text, out_type=str)) for text in sorted(parts)]
        encoded.sort(key=lambda pair: len(pair[1]))
        result = {}
        for index in range(0, len(encoded), 320):
            batch = encoded[index:index + 320]
            translated = translator.translate_batch([tokens for _, tokens in batch], beam_size=1,
                                                    max_batch_size=24, max_input_length=512,
                                                    max_decoding_length=512)
            for (original, _), item in zip(batch, translated):
                output = tokenizer.decode(item.hypotheses[0]).strip()
                if output and PLACEHOLDER.findall(output) == PLACEHOLDER.findall(original):
                    result[original] = output
            if index % 1600 == 0:
                print(f"Переведено фрагментов: {min(index + len(batch), len(encoded))}/{len(encoded)}", flush=True)
        return result

    translated = translate(all_parts)
    # Keep identifiers, commands and references verbatim, even when a model drops a placeholder.
    fallback_parts = {part.strip() for text in all_parts - translated.keys()
                      for part in PLACEHOLDER.split(text) if re.search(r"[a-zA-Z]", part)}
    fallback = translate(fallback_parts) if fallback_parts else {}

    def resolve(text):
        if text in translated:
            return translated[text]
        pieces = re.split(f"({PLACEHOLDER.pattern})", text)
        return "".join(re.sub(r"\S(?:[\s\S]*\S)?", lambda match: fallback.get(match[0], match[0]), part)
                       if not PLACEHOLDER.fullmatch(part) else part for part in pieces)

    def russian(text):
        pieces, secured = prepared[text]
        return restore("".join(before + (resolve(body) if body else "") + after for before, body, after in pieces), secured)

    for key, hashed, name, description in missing:
        name_ru = GLOSSARY[name] if name in GLOSSARY else russian(name)
        description_ru = DESCRIPTIONS.get(description)
        if description_ru is None:
            description_ru = russian(description) if description else ""
        matches[key] = [hashed, name_ru, description_ru]
    snapshot = json.dumps({"format": FORMAT, "entries": matches}, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    TARGET.write_bytes(gzip.compress(snapshot.encode(), compresslevel=9, mtime=0))
    print(f"Записано {len(matches)} записей в {TARGET.name}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
