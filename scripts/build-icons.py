"""「写真」のアプリアイコンを書き出す（platform.safari）。

元の絵（.ghost/materials/app-icon-source.jpg、1024×1024、粘土の花）を縮めるだけ。
描き直さず、色も変えず、角丸も付けない（OSが付ける）。地は白のまま、透過にしない。

    python3 scripts/build-icons.py

必要なもの：Pillow。
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / '.ghost' / 'materials' / 'app-icon-source.jpg'
OUT = ROOT / 'public' / 'icons'
GROUND = (255, 255, 255)  # 元の絵の地の白


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    src = Image.open(SRC).convert('RGB')
    for name, size in [('apple-touch-icon.png', 180), ('favicon-32.png', 32), ('icon-192.png', 192), ('icon-512.png', 512)]:
        src.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)
    # maskable：絵を76%に縮めて白い地の中央に（どの形に切り抜かれても絵が欠けない）
    canvas = Image.new('RGB', (512, 512), GROUND)
    inner = round(512 * 0.76)
    canvas.paste(src.resize((inner, inner), Image.LANCZOS), ((512 - inner) // 2, (512 - inner) // 2))
    canvas.save(OUT / 'icon-512-maskable.png', optimize=True)


if __name__ == '__main__':
    main()
