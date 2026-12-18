"""Install the local dependencies, build the dashboard, and run both on one port."""

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv


ROOT = Path(__file__).resolve().parent
VENV = ROOT / '.venv'


def install_if_needed(group, inputs, command, ready=True):
    stamp = VENV / f'hey-pantry-{group}.sha256'
    digest = hashlib.sha256(b'\0'.join(path.read_bytes() for path in inputs)).hexdigest()
    if not ready or not stamp.exists() or stamp.read_text() != digest:
        subprocess.run(command, cwd=ROOT, check=True)
        stamp.write_text(digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--camera', help='OpenCV camera index or a video file')
    parser.add_argument('--config', type=Path, help='Exported kitchen configuration JSON')
    parser.add_argument('--port', type=int, default=8765, help='Loopback port (default: 8765)')
    args = parser.parse_args()
    if args.port not in range(1, 65536):
        parser.error('--port must be between 1 and 65535')
    if args.config and not args.config.is_file():
        parser.error(f'Kitchen configuration does not exist: {args.config}')
    if sys.version_info < (3, 11):
        parser.error('Hey Pantry requires Python 3.11 or later')
    npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
    if npm is None:
        parser.error('Install a supported Node.js version with npm (Node.js 22.12+ or 24 LTS).')

    env = os.environ.copy()
    if args.camera is not None:
        camera = Path(args.camera)
        env['HEY_PANTRY_CAMERA'] = str(camera.resolve()) if camera.is_file() else args.camera
    if args.config:
        env['HEY_PANTRY_CONFIG'] = str(args.config.resolve())
    env['HEY_PANTRY_FRONTEND'] = str(ROOT / 'dist')
    url = f'http://127.0.0.1:{args.port}'
    origins = [url, f'http://localhost:{args.port}', env.get('HEY_PANTRY_ORIGINS', '')]
    env['HEY_PANTRY_ORIGINS'] = ','.join(filter(None, origins))

    python = VENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if not python.exists():
        venv.EnvBuilder(with_pip=True).create(VENV)
    requirements = ROOT / 'backend/requirements.txt'
    inputs = [requirements]
    if env.get('HEY_PANTRY_CAMERA'):
        inputs.append(ROOT / 'backend/requirements-vision.txt')
    install_if_needed('python', inputs, [str(python), '-m', 'pip', 'install', '-r', str(inputs[-1])])
    install_if_needed('npm', [ROOT / 'package.json', ROOT / 'package-lock.json'],
                      [npm, 'ci', '--cache', str(VENV / 'npm-cache')],
                      ready=(ROOT / 'node_modules/vite/package.json').is_file())
    subprocess.run([npm, 'run', 'build'], cwd=ROOT, check=True)

    print(f'Open {url}/counter to scan the counter or {url}/?live=1 to start cooking. Press Ctrl+C to stop Hey Pantry.', flush=True)
    server = [str(python), '-m', 'uvicorn', 'backend.app:app', '--host', '127.0.0.1', '--port', str(args.port)]
    if (ROOT / '.env').is_file():
        server.extend(['--env-file', str(ROOT / '.env')])
    return subprocess.run(server, cwd=ROOT, env=env).returncode


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(0)
    except subprocess.CalledProcessError as exc:
        print(f'Setup command failed (exit {exc.returncode}). See the output above.', file=sys.stderr)
        raise SystemExit(exc.returncode)
