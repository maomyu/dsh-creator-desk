#!/usr/bin/env python3
"""Run a presentation asset job with a user-selected local Blender installation."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys


def find_blender(override):
    if override:
        return shutil.which(override)
    found = shutil.which('blender')
    if found:
        return found
    candidates = [Path('/Applications/Blender.app/Contents/MacOS/Blender')]
    if sys.platform == 'win32':
        base = Path(os.environ.get('ProgramFiles', 'C:/Program Files')) / 'Blender Foundation'
        candidates.extend(sorted(base.glob('Blender */blender.exe'), reverse=True))
    return next((str(path) for path in candidates if path.is_file() and os.access(path, os.X_OK)), None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend', choices=['blender'], required=True)
    parser.add_argument('--binary', help='Path to the Blender executable')
    parser.add_argument('--scene', type=Path, help='Existing .blend file to open')
    parser.add_argument('--script', required=True, type=Path, help='Project bpy script')
    parser.add_argument('args', nargs=argparse.REMAINDER, help='Project parameters after --')
    options = parser.parse_args()
    executable = find_blender(options.binary or os.environ.get('BLENDER_BIN'))
    if not executable:
        parser.error('未找到 Blender。可用 --binary 传入可执行文件的位置。')
    for path in (options.scene, options.script):
        if path and not path.is_file():
            parser.error(f'找不到输入文件 {path}')
    cmd = [executable, '--background', '--factory-startup', '--disable-autoexec']
    if options.scene:
        cmd.append(str(options.scene.resolve()))
    cmd += ['--python-exit-code', '1', '--python', str(options.script.resolve())]
    if options.args:
        cmd += ['--', *(options.args[1:] if options.args[0] == '--' else options.args)]
    return subprocess.run(cmd).returncode


if __name__ == '__main__':
    sys.exit(main())
