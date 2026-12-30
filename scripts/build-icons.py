"""「写真」のアプリアイコンを書き出す。

ホーム画面とタブのアイコンは、白い地を残さず、粘土の色を端まで（オーナーの依頼、2026-12-23）。
  .ghost/materials/app-icon-square.jpg    元の絵の粘土の地を端まで延ばした正方形
  .ghost/materials/app-icon-maskable.jpg  同じものを引きにして、被写体を安全な円に収めたもの
アプリの中の画面で見せる絵（art-*）は、元の絵（app-icon-source.jpg）を縮めるだけ。
被写体は描き直さず、色も変えず、角丸も付けない（OSが付ける）。

    python3 scripts/build-icons.py

必要なもの：Pillow。
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MATERIALS = ROOT / '.ghost' / 'materials'
OUT = ROOT / 'public' / 'icons'
ART = []  # アプリの中の画面で使う大きさ
WELCOME = 336  # 初回の画面の絵（112px の3倍）


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    square = Image.open(MATERIALS / 'app-icon-square.jpg').convert('RGB')
    for name, size in [('apple-touch-icon.png', 180), ('favicon-32.png', 32), ('icon-192.png', 192), ('icon-512.png', 512)]:
        square.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)
    maskable = Image.open(MATERIALS / 'app-icon-maskable.jpg').convert('RGB')
    maskable.resize((512, 512), Image.LANCZOS).save(OUT / 'icon-512-maskable.png', optimize=True)
    src = Image.open(MATERIALS / 'app-icon-source.jpg').convert('RGB')
    for size in ART:
        src.resize((size, size), Image.LANCZOS).save(OUT / f'art-{size}.png', optimize=True)
    src.resize((WELCOME, WELCOME), Image.LANCZOS).save(OUT / f'art-{WELCOME}.webp', 'WEBP', quality=95, method=6)


if __name__ == '__main__':
    main()
