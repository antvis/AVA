# 珊瑚白化监测补点数据来源

- [论文](https://www.nature.com/articles/s41597-022-01121-y)
- [数据发布页](https://www.bco-dmo.org/dataset/773466/description)

BCO-DMO 773466 v2（2022-10-14），DOI [10.26008/1912/bco-dmo.773466.2](https://doi.org/10.26008/1912/bco-dmo.773466.2)，CC BY 4.0。van Woesik 与 Burkepile 的数据，论文作者为 van Woesik 与 Kratochwill。
官方 CSV MD5 与发布页一致，数据 SHA-256 为 `78cc014b1e7887f26f4c44a40d4d9213212f3c6217541c6a1b69e723b61bfacb`。选择 2016–2017 年、纬度 -24 至 -10、经度 142 至 156 的观测，保留调查与地点字段。
格点为 NOAA Coral Reef Watch v3.1，经 [PacIOOS ERDDAP](https://pae-paha.pacioos.hawaii.edu/erddap/griddap/dhw_5km.html) 提供。按同一区域请求 CRW_DHW，每 14 天、每 8 个原始经纬格点取样。保留返回的 NetCDF 与内嵌查询元数据。

## 离线文件 SHA-256

```text
3af93e83416dbae405649205af8ae43e9d1838dada70d44f5296761d85282ac5  README.md
2111f1b8daf20256647329e4a3d84ea7c418d321cf16ddfd5fb8366176ab56e3  heat-stress.nc
e0d41d63e95fd6974e469542de02715eac9772fa5bfc69f8aad7a9aac68b5660  surveys.tsv
```
