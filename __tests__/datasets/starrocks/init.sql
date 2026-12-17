-- Run only on an isolated StarRocks test cluster.
CREATE DATABASE ava_starrocks_test;
USE ava_starrocks_test;
CREATE TABLE orders (id INT NOT NULL, amount DECIMAL(12,2), city VARCHAR(40))
DUPLICATE KEY(id) DISTRIBUTED BY HASH(id) BUCKETS 1 PROPERTIES ("replication_num" = "1");
INSERT INTO orders VALUES (1, 12, 'Shanghai'), (2, 22, 'Beijing'), (3, 66, NULL);
CREATE TABLE customers (id INT NOT NULL, name VARCHAR(40))
PRIMARY KEY(id) DISTRIBUTED BY HASH(id) BUCKETS 1 PROPERTIES ("replication_num" = "1");
INSERT INTO customers VALUES (1, 'Ada'), (2, 'Bob');
CREATE USER 'ava_test'@'%' IDENTIFIED BY 'ava_test_password';
GRANT SELECT ON ALL TABLES IN DATABASE ava_starrocks_test TO USER 'ava_test'@'%';
