-- Load into a disposable seekdb V1.4.1 instance before running the integration test.
CREATE DATABASE ava_seekdb_test CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE ava_seekdb_test;

CREATE TABLE customers (
  id INT PRIMARY KEY,
  name VARCHAR(40) NOT NULL
);

CREATE TABLE orders (
  id BIGINT UNSIGNED PRIMARY KEY,
  customer_id INT NOT NULL,
  status ENUM('pending', 'paid') NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  placed_at DATETIME(3) NOT NULL,
  expedited TINYINT(1) NOT NULL,
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES customers(id)
);

INSERT INTO customers VALUES (1, 'Alice'), (2, 'Bob');
INSERT INTO orders VALUES
  (1001, 1, 'paid', 19.90, '2024-03-01 09:00:00.123', 1),
  (1002, 2, 'pending', 30.10, '2024-03-02 10:30:00.000', 0);

CREATE TABLE labels (id INT PRIMARY KEY, `state label` ENUM('', 'Paid', '等待') NULL);
INSERT INTO labels VALUES (1, ''), (2, 'Paid'), (3, '等待'), (4, NULL);

CREATE USER 'ava_test'@'%' IDENTIFIED BY 'ava_test_password';
GRANT SELECT ON ava_seekdb_test.* TO 'ava_test'@'%';
