"""Make a MeTube audio playlist show up as a playlist in Jellyfin.

yt-dlp runs this after each finished download, with the file's path. For a
song in <music>/<Playlist>/ it rewrites two files:

  <music>/<Playlist>.m3u8       the playlist Jellyfin shows, in file-name order
  <music>/<Playlist>/album.nfo  names the folder after the playlist; without it
                                Jellyfin uses the first song's album tag

Anything else (single songs, videos) is left alone.
"""

import fcntl
import os
import sys
from pathlib import Path
from xml.sax.saxutils import escape

AUDIO = {".aac", ".flac", ".m4a", ".mka", ".mp3", ".ogg", ".opus", ".wav"}


def write(path: Path, text: str) -> None:
    """Replace path in one step, and only when its content changes."""
    data = text.encode("utf-8", "surrogateescape")
    if path.is_file() and path.read_bytes() == data:
        return
    tmp = path.with_name(".playlist.tmp")
    tmp.write_bytes(data)
    tmp.replace(path)


def main() -> None:
    music = Path(os.environ["AUDIO_DOWNLOAD_DIR"])
    folder = Path(sys.argv[1]).parent
    # YouTube Music albums arrive as "Album - <name>"; their tags are right.
    if folder.parent != music or folder.name.startswith("Album - "):
        return

    # Downloads run in parallel, so one update at a time.
    with open("/tmp/playlist.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        songs = sorted(
            f.name
            for f in folder.iterdir()
            if f.suffix.lower() in AUDIO and not f.name.startswith(".")
        )
        lines = ["#EXTM3U", *(f"./{folder.name}/{song}" for song in songs)]
        write(music / f"{folder.name}.m3u8", "\n".join(lines) + "\n")
        write(
            folder / "album.nfo",
            '<?xml version="1.0" encoding="utf-8" standalone="yes"?>\n'
            f"<album>\n  <title>{escape(folder.name)}</title>\n"
            "  <lockedfields>Name</lockedfields>\n</album>\n",
        )


if __name__ == "__main__":
    try:
        main()
    except Exception as err:  # the song is saved; don't mark it as failed
        print(f"playlist.py: {err!r}", file=sys.stderr)
