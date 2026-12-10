# 维基导航断点与新增链接数据来源

- [论文](https://snap.stanford.edu/class/cs224w-readings/west12wayfinding.pdf)
- [数据发布页](https://snap.stanford.edu/data/wikispeedia.html)

Stanford SNAP `wikispeedia_paths-and-graph.tar.gz` 下载归档（2026-12-08 核查）。SHA-256 为 `97697096f5d2dcb77aa69e3992305c6c561de89edb9fb10b5ad9feaf8ba534d5`。
保留五份原始 TSV 及头部说明，移除归档中的派生距离矩阵与其他文件。源文件头要求引用 West 与 Leskovec（WWW 2012）及 West、Pineau 和 Precup（IJCAI 2009）。发布页未单列路径归档的再分发许可，当前快照用于本地评测。

## 离线文件 SHA-256

```text
1f8f00453f257aa19444e7cdf61e4d6595637208d5bb45707634b8cce39dbea9  README.md
a70d592a51542cf8bcf69fd166ba9c4045765d5a0e321ad4673766b1c62344be  articles.tsv
659412a49a7cba380d63ab98a714ebde7211d3d90cec9cf7b80a8dd4d5a12e9a  categories.tsv
fc2352342a87b993c077e34233e4ca0a980968ba4587c491f24e1f11e823a24d  links.tsv
7a42f1765998737047d990cb131241450027ed76d7f2de004b36f356352c6d8b  paths_finished.tsv
499cf277fc4031034b3d47af775b32b4caf500c7c321c92357ba8688c755ff39  paths_unfinished.tsv
```
