"""Refresh the Russian MITRE catalogs without sending catalog text to a service."""

import argparse
from collections import Counter
import gzip
import hashlib
import json
import os
from pathlib import Path
import re

DATA = Path(__file__).resolve().parents[1] / "data"
TARGET = DATA / "mitre-ru.json.gz"
FORMAT = "playnarium-mitre-ru@2"

# Keep names which are often mistaken for prose by a general-purpose model.
PRODUCTS = (
    "Have I Been Pwned", "Pwned Passwords", "Active Directory", "Group Policy Management Console",
    "Microsoft Local Administrator Password Solution", "Microsoft Entra ID", "Azure Active Directory",
    "Google Authenticator", "Microsoft Authenticator", "Microsoft 365", "Microsoft Office",
    "Microsoft Defender", "Windows Defender Exploit Guard", "Windows Defender",
    "Windows Management Instrumentation", "Windows Event Log", "Windows Event Forwarding",
    "Windows PowerShell", "Windows Script Host", "Windows Terminal", "Windows Update",
    "Remote Desktop Services", "Resource Monitor", "Process Monitor", "Process Explorer",
    "Amazon Web Services", "Google Cloud Platform", "Google Cloud", "Google Workspace",
    "Google Drive", "Google Chrome", "Google Safe Browsing", "Google Docs", "AppleScript",
    "Microsoft Edge", "Mozilla Firefox", "Internet Explorer", "Task Scheduler",
    "Network Level Authentication", "Local Security Authority", "Network Policy Server",
    "CIS Benchmarks", "SCAP Security Guide", "Secure Boot", "SentinelOne", "CrowdStrike",
    "Cisco Umbrella", "Palo Alto Networks", "Cortex XDR", "Suricata", "Snort", "Wireshark",
    "Windows", "Microsoft", "Linux", "macOS", "Unix", "Android", "Office 365", "PowerShell",
    "MITRE ATT&CK", "D3FEND", "AWS", "Azure", "Docker", "Kubernetes", "OpenShift", "OpenSSL",
    "Bitwarden", "1Password", "LastPass", "KeePass", "Okta", "BitLocker", "AppArmor",
    "SELinux", "Lynis", "Ansible", "Puppet", "Chef", "OpenSCAP", "Hashcat", "Dropbox",
    "Sherlock", "John the Ripper", "Cobalt Strike", "BloodHound", "Metasploit", "Mimikatz",
    "NIST SP 800-63B", "NIST", "GitHub", "GitLab", "OneDrive", "SharePoint", "Outlook",
    "Exchange Online", "YubiKey", "RSA SecurID", "Intune", "Duo Security", "Thales SafeNet",
    "Sysinternals", "Sophos", "Elastic Security", "Splunk", "Sysmon", "VirusTotal",
    "pam_pwquality", "pam_tally2", "pam_faillock", "pam_pwhistory", "pwunconv",
)
CITATION = r"\(Citation:\s*[^\r\n]*?\)(?=\s|[().,;:]|$)"
MARKDOWN_LINK = r"!?\[[^\]\r\n]*\]\((?:[^()\s]|\([^()\s]*\))+\)"
INLINE_CODE = r"<code\b[^>]*>[\s\S]*?</code>|\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\r\n]+\x60"
URL = r"https?://[^\s<>()]+"
TECHNICAL = (
    r"(?<![\w-])[A-Z][A-Z0-9]+(?:[-.][A-Z0-9]+)*(?![\w-])",
    r"\b[A-Za-z]+[a-z][A-Z][A-Za-z0-9]+\b",
    r"\b0x[0-9a-fA-F]+\b",
    r"\b[\w.-]+\.(?:exe|dll|ps1|lnk|vbs|bat|sys|jar|zip|msi|sh|json|xml|conf|sock|dylib|plist)\b",
    r"(?<![\w/])(?:[A-Za-z]:\\|\\\\|/(?:etc|var|usr|bin|sys|dev|proc|tmp|home|opt)/)[^\s<>,;()\x60]+",
    r"(?<![\w])--[a-z][a-z\d-]+\b",
)
MARKUP = (INLINE_CODE, MARKDOWN_LINK, CITATION, URL, r"</?[A-Za-z][\w:-]*(?:\s[^<>]*)?/?>",
          r"&(?:#x?[0-9a-fA-F]+|[A-Za-z]+);")
LINKED_NAME = re.compile(r"\[([^\]\[\r\n]+)\]\(https://attack\.mitre\.org/(?:software|groups|campaigns)/[^)\s]+\)")
MARKER = re.compile(r"ZZ(\d{4})Q")
ALTERNATE = re.compile(r"\[(\d{4})\]")
BREAK = re.compile(r"(\r?\n+|(?<=[.!?]) +(?=[A-ZÄÖÜА-Я]))")
LIST_PREFIX = re.compile(r"^(\s*(?:(?:[-*+] |#{1,6} |\d+\. ))?)")

# Translate these phrases consistently when the English source uses the stated term.
TERMINOLOGY = (
    ("lateral movement", r"\bбоков(?:ое|ого|ому|ым|ом)\s+(?:движени|перемещени)(е|я|ю|ем|и)\b",
     lambda m: {"е": "горизонтальное перемещение", "я": "горизонтального перемещения",
                "ю": "горизонтальному перемещению", "ем": "горизонтальным перемещением",
                "и": "горизонтальном перемещении"}[m[1].lower()]),
    ("threat actor", r"\bакторы угроз\b", "субъекты угроз"),
    ("hardening", r"\bзакаливани(е|я|ю|ем|и)\b",
     lambda m: {"е": "усиление защиты", "я": "усиления защиты", "ю": "усилению защиты",
                "ем": "усилением защиты", "и": "усилении защиты"}[m[1].lower()]),
    ("malware", r"\bвредоносные программы и вредоносное программное обеспечение\b", "вредоносное ПО"),
    ("credentials", r"\bкреденциал(ов|ам|ами|ах|ы)\b",
     lambda m: {"ов": "учётных данных", "ам": "учётным данным", "ами": "учётными данными",
                "ах": "учётных данных", "ы": "учётные данные"}[m[1].lower()]),
    ("execut", r"\bудал[её]нной казни\b", "удалённого выполнения кода"),
    ("execut", r"\bказн(ь|и|ью)\b",
     lambda m: {"ь": "выполнение", "и": "выполнения", "ью": "выполнением"}[m[1].lower()]),
    ("compromise", r"\bкомпромисс(?= в цепочке поставок)", "компрометация"),
    ("call", r"\bпозвонить по телефону(?=\s*(?:\x60|\w+\(\)))", "вызвать"),
)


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


def protection(source):
    linked = {match for _, description in source.values() for match in LINKED_NAME.findall(description)
              if re.fullmatch(r"[A-Z][\w .+&-]{3,60}", match) and match not in {"Access", "Discovery", "Remote Services"}}
    names = "|".join(re.escape(name) for name in sorted(set(PRODUCTS) | linked, key=lambda name: (-len(name), name)))
    return re.compile("|".join((*MARKUP, rf"(?<![\w-])(?:{names})(?!\w)", *TECHNICAL)))


def prepare(value, protect):
    secured = []

    def mask(match):
        secured.append(match[0])
        return f"ZZ{9000 + len(secured) - 1}Q"

    masked = protect.sub(mask, value)
    segments = []
    for part in BREAK.split(masked):
        prefix = LIST_PREFIX.match(part)[0]
        body = part[len(prefix):].rstrip()
        suffix = part[len(prefix) + len(body):]
        translatable = re.search(r"[A-Za-z]", MARKER.sub("", body))
        segments.append((prefix, body, suffix, bool(translatable)))
    return segments, secured


def acceptable(source, translation, markers):
    if not translation or not re.search(r"[А-Яа-яЁё]", translation):
        return False
    if markers.findall(source) != markers.findall(translation):
        return False
    # Discard boundaries or punctuation that the model has attached inside another marker.
    remainder = markers.sub("", translation)
    if re.search(r"ZZ\s*\d{3,}|9\d{3}\s*Q|_{2,}", remainder):
        return False
    clean_source, clean_translation = markers.sub("", source), remainder
    if len(clean_source.split()) >= 10 and len(clean_translation.split()) * 2 < len(clean_source.split()):
        return False
    return True


def clean_terms(english, translation):
    def preserve_case(match):
        corrected = replace(match) if callable(replace) else replace
        return corrected.capitalize() if match[0][0].isupper() else corrected

    for source, pattern, replace in TERMINOLOGY:
        if source in english.lower():
            translation = re.sub(pattern, preserve_case, translation, flags=re.IGNORECASE)
    return translation


def restore(segments, secured, translations):
    result = "".join(prefix + (translations.get(body, body) if needs_translation else body) + suffix
                     for prefix, body, suffix, needs_translation in segments)
    return MARKER.sub(lambda token: secured[int(token[1]) - 9000], result)


def read_snapshot():
    previous = load(TARGET) if TARGET.exists() else {}
    return previous.get("entries", {}) if previous.get("format") == FORMAT else {}


def translate_missing(missing, model, protect):
    import ctranslate2 as ct
    import sentencepiece as spm

    tokenizer = spm.SentencePieceProcessor(model_file=str(model / "sentencepiece.model"))
    threads = min(8, os.cpu_count() or 1)
    translator = ct.Translator(str(model / "model"), compute_type="int8",
                               inter_threads=2, intra_threads=max(1, threads // 2))
    prepared = {text: prepare(text, protect) for text in set(missing)}
    parts = {body for segments, _ in prepared.values() for _, body, _, needed in segments if needed}
    def translate(texts, markers):
        encoded = [(text, tokens) for text in sorted(texts)
                   if len(tokens := tokenizer.encode(text, out_type=str)) <= 512]
        encoded.sort(key=lambda pair: len(pair[1]))
        result = {}
        for index in range(0, len(encoded), 320):
            batch = encoded[index:index + 320]
            output = translator.translate_batch([tokens for _, tokens in batch], beam_size=2,
                                                max_batch_size=24, max_input_length=512,
                                                max_decoding_length=512)
            for (source, _), item in zip(batch, output):
                translation = tokenizer.decode(item.hypotheses[0]).strip()
                if acceptable(source, translation, markers):
                    result[source] = clean_terms(source, translation)
            if index % 1600 == 0 or index + len(batch) == len(encoded):
                print(f"Обработано фрагментов: {min(index + len(batch), len(encoded))}/{len(encoded)}", flush=True)
        return result

    translated = translate(parts, MARKER)
    alternate = {MARKER.sub(r"[\1]", text): text for text in parts - translated.keys() if MARKER.search(text)}
    if alternate:
        for alternative, translation in translate(alternate, ALTERNATE).items():
            canonical = ALTERNATE.sub(r"ZZ\1Q", translation)
            original = alternate[alternative]
            if acceptable(original, canonical, MARKER):
                translated[original] = canonical
    print(f"Фрагменты, сохранённые в оригинале после проверки: {len(parts - translated.keys())}/{len(parts)}", flush=True)
    return {text: restore(segments, secured, translated) for text, (segments, secured) in prepared.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, help="Directory with the Argos model and SentencePiece data")
    parser.add_argument("--check", action="store_true", help="Check the snapshot without using the model")
    args = parser.parse_args()
    source = records()
    review = json.loads((DATA / "mitre-ru-reviewed.json").read_text(encoding="utf-8"))
    names, descriptions = review["names"], review["descriptions"]
    available = read_snapshot()
    protect = protection(source)
    entries = {}
    missing = {}

    for key, (name, description) in source.items():
        hashed = digest(name, description)
        previous = available.get(key)
        cached = previous if previous and previous[0] == hashed else None
        reviewed = descriptions.get(key)
        reviewed_description = "\n".join(reviewed["lines"]) if reviewed and reviewed["source"] == hashed else None
        localized_name = names.get(name, cached[1] if cached else None)
        localized_body = reviewed_description if reviewed_description is not None else cached[2] if cached else None
        if reviewed_description is None and cached:
            revised = clean_terms(description, localized_body)
            if revised != localized_body and Counter(protect.findall(revised)) == Counter(protect.findall(localized_body)):
                localized_body = revised
        if localized_name is None or (localized_body is None and description):
            missing[key] = (localized_name, localized_body)
        entries[key] = [hashed, localized_name, localized_body or ""]

    print(f"Русский справочник MITRE: {len(entries) - len(missing)}/{len(entries)}, "
          f"без русской записи: {len(missing)}", flush=True)
    if args.check:
        return int(bool(missing) or entries != available)
    if missing:
        if not args.model:
            parser.error("Для обновления переводов укажите --model.")
        texts = [source[key][index] for key, fields in missing.items()
                 for index in (0, 1) if fields[index] is None and source[key][index]]
        translations = translate_missing(texts, args.model, protect)
        for key, fields in missing.items():
            for index, field in enumerate(fields):
                original = source[key][index]
                if field is None and original:
                    entries[key][index + 1] = translations[original]
    snapshot = json.dumps({"format": FORMAT, "entries": entries}, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    TARGET.write_bytes(gzip.compress(snapshot.encode(), compresslevel=9, mtime=0))
    print(f"Записано {len(entries)} записей в {TARGET.name}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
