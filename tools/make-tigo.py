#!/usr/bin/env python3
"""Builds WaveformTigo, a renamed copy of the plugin: python3 tools/make-tigo.py

WaveformTigo is src/Waveform (with the display choice) under another name, installed by hand in the
plugin folder of LMS instead of Waveform from the repository. Only the Perl package and the URL paths
change; the rest stays the same, so the plugin replaces Waveform without losing anything:
  - the CLI commands (waveform get/status/put, waveform ready): Cast Now Playing and VU Meter keep working
  - <cachedir>/waveform.db: the waveforms already computed are used
  - prefs plugin.waveform: the settings stay
  - the custom.js markers: the block of Waveform in Material is replaced by ours
Waveform and WaveformTigo must not be installed at the same time.

Writes dist/WaveformTigo/ (the folder for <config>/cache/Plugins/) and dist/WaveformTigo-<version>.zip
(older zips are removed).
With --test, runs tests/*.t against the renamed copy.
"""
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'src' / 'Waveform'
NAME = 'WaveformTigo'
TITLE = 'Waveform Tigo'
TIGO_REVISION = 37    # the fourth part of the version, after the upstream version
TEXT_SUFFIXES = {'.pm', '.txt', '.html', '.js', '.xml', '.css', '.md', '.py', '.t'}


def rename(text):
    text = text.replace('Plugins::Waveform::', f'Plugins::{NAME}::')
    text = text.replace('Plugins/Waveform/', f'Plugins/{NAME}/')
    return text.replace('plugins/Waveform/', f'plugins/{NAME}/')


def upstream_version():
    m = re.search(r'<plugin name="Waveform" version="([\d.]+)"', (ROOT / 'repo.xml').read_text(encoding='utf-8'))
    return m.group(1)


def check_template(path):
    """Every block directive of a Template Toolkit page has its END; LMS shows an empty page otherwise (only server.log says why)."""
    stack = []
    text = path.read_text(encoding='utf-8')
    for m in re.finditer(r'\[%-?\s*(\w+)', text):
        word, line = m.group(1), text.count('\n', 0, m.start()) + 1
        if word in ('IF', 'UNLESS', 'FOREACH', 'FOR', 'WHILE', 'WRAPPER', 'BLOCK', 'SWITCH', 'FILTER', 'TRY'):
            stack.append((word, line))
        elif word == 'END':
            if not stack:
                raise SystemExit(f'{path}: line {line}: END without a block')
            stack.pop()
    if stack:
        raise SystemExit(f'{path}: line {stack[-1][1]}: {stack[-1][0]} without END')


def build(dest, version):
    for path in sorted(SRC.rglob('*')):
        rel = path.relative_to(SRC).as_posix().replace('plugins/Waveform/', f'plugins/{NAME}/')
        out = dest / rel
        if path.is_dir():
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        if path.suffix not in TEXT_SUFFIXES:
            shutil.copy2(path, out)
            continue
        text = rename(path.read_text(encoding='utf-8'))
        if rel == 'install.xml':
            text = re.sub(r'<version>[^<]*</version>', f'<version>{version}</version>', text)
            # questions about WaveformTigo go to its maker, not to the author of Waveform
            text = re.sub(r'<creator>[^<]*</creator>', '<creator>Tigo72 (based on Waveform by nas963)</creator>', text)
        if rel == 'strings.txt':
            text = re.sub(r'(?m)^(PLUGIN_WAVEFORM\n\tEN\t)Waveform\n(\tNL\t)Waveform$', rf'\g<1>{TITLE}\n\g<2>{TITLE}', text)
            if f'\tNL\t{TITLE}\n' not in text:
                raise SystemExit('strings.txt: plugin name not set')
        out.write_text(text, encoding='utf-8')
    for page in sorted(dest.rglob('*.html')):
        check_template(page)
    if f'<version>{version}</version>' not in (dest / 'install.xml').read_text(encoding='utf-8'):
        raise SystemExit('install.xml: version not set')


def run_tests():
    with tempfile.TemporaryDirectory() as tmp:
        lib = pathlib.Path(tmp) / 'lib'
        build(lib / 'Plugins' / NAME, '0.0.0')
        tests = pathlib.Path(tmp) / 'tests'
        tests.mkdir()
        for t in sorted((ROOT / 'tests').glob('*.t')):
            (tests / t.name).write_text(rename(t.read_text(encoding='utf-8')), encoding='utf-8')
        fail = False
        for t in sorted(tests.glob('*.t')):
            print(f'== {t.name}', flush=True)
            fail |= subprocess.run(['perl', f'-I{lib}', str(t)]).returncode != 0
        return not fail


def main():
    if '--test' in sys.argv[1:]:
        raise SystemExit(0 if run_tests() else 1)

    version = f'{upstream_version()}.{TIGO_REVISION}'
    dist = ROOT / 'dist'
    folder = dist / NAME
    shutil.rmtree(folder, ignore_errors=True)
    build(folder, version)

    files = sorted(p for p in folder.rglob('*') if p.is_file())
    with zipfile.ZipFile(dist / f'{NAME}-{version}.zip', 'w', zipfile.ZIP_DEFLATED) as z:
        for p in files:
            z.write(p, p.relative_to(dist).as_posix())

    for old in dist.glob(f'{NAME}-*.zip'):
        if old.name != f'{NAME}-{version}.zip':
            old.unlink()
    print(f'{folder}\n{dist / f"{NAME}-{version}.zip"}')


if __name__ == '__main__':
    main()
