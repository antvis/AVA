"""Optional full public download. Keep the archive outside the example."""

import argparse
import hashlib
import urllib.request
import zipfile
from pathlib import Path

URL = "https://api.kaggle.com/v1/datasets/download/dilwong/flightprices"


def download(target):
    if target.exists():
        raise FileExistsError(target)
    partial = target.with_suffix(".partial")
    digest = hashlib.sha256()
    with urllib.request.urlopen(URL, timeout=120) as response, partial.open("xb") as f:
        while block := response.read(1024**2):
            f.write(block)
            digest.update(block)
    if partial.stat().st_size != 5920770411:
        raise ValueError("Expected Flight Prices version 1. Check the download or Kaggle login.")
    with zipfile.ZipFile(partial) as z:
        if z.getinfo("itineraries.csv").CRC != 0x21364FA3:
            raise ValueError("Unexpected source version")
    partial.rename(target)
    print(target, digest.hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("target", type=Path)
    download(parser.parse_args().target)
