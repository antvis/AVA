# 数据中心硬盘更换优先级数据来源

- [论文](https://repository.essex.ac.uk/44038/)
- [数据发布页](https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data)

Backblaze Drive Stats 2013 年年度归档 [data_2013.zip](https://f001.backblazeb2.com/file/Backblaze-Hard-Drive-Data/data_2013.zip)。
仅取 2013-10-01 至 2013-11-30 的 61 个完整日快照。ZIP 中逐日文件的长度和 CRC32 均已验证，逐日源文件哈希见 [raw-input-sha256.txt](raw-input-sha256.txt)。裁剪字段后按月写入 ZSTD Parquet，保留每天全体设备。
Backblaze 公开 Drive Stats 并请求保留来源署名。研究论文覆盖时期更长。

## 离线文件 SHA-256

```text
0cd724a69fbd352cccf7be904a99843f205e7e963f4c718098bafb463a9b1f73  README.md
fb1a4d06bb6b3d230523c3d7b616aae659a491cd9e8d71cd445cc6284e294310  drives/month=2013-10/observations.parquet
21a849a3cacbd6cb0fd1b89d75556bf0d09aa21ebdd1c9f0ef74aff30f4f5554  drives/month=2013-11/observations.parquet
```
