# 在线零售客户复购与跟进优先级数据说明

原始 `online-retail.xlsx` 的 `Online Retail` 工作表以发票商品行记录，含 InvoiceNo、StockCode、Description、Quantity、InvoiceDate、UnitPrice、CustomerID、Country。
UnitPrice 为英镑单价，Quantity 可为负，发票号 C 前缀为取消。上游没有可靠的取消到原订单的逐条键。应分别核算销售、取消及未能识别客户的部分。可用 openpyxl 的只读迭代处理整个文件。
