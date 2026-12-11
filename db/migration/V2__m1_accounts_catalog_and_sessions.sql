CREATE TABLE canteen (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    enabled BOOLEAN NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE stall (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    canteen_id BIGINT NOT NULL,
    name VARCHAR(150) NOT NULL,
    pickup_location VARCHAR(255) NOT NULL,
    enabled BOOLEAN NOT NULL,
    CONSTRAINT fk_stall_canteen FOREIGN KEY (canteen_id) REFERENCES canteen(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE account (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    login_name VARCHAR(128) COLLATE utf8mb4_0900_bin NOT NULL,
    password_hash CHAR(60) CHARACTER SET ascii NOT NULL,
    role VARCHAR(16) NOT NULL,
    enabled BOOLEAN NOT NULL,
    session_revision BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT uq_account_login_name UNIQUE (login_name),
    CONSTRAINT ck_account_role CHECK (role IN ('STUDENT', 'STAFF', 'ADMIN'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE staff_stall (
    account_id BIGINT NOT NULL,
    stall_id BIGINT NOT NULL,
    PRIMARY KEY (account_id, stall_id),
    CONSTRAINT fk_staff_stall_account FOREIGN KEY (account_id) REFERENCES account(id),
    CONSTRAINT fk_staff_stall_stall FOREIGN KEY (stall_id) REFERENCES stall(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE station (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    stall_id BIGINT NOT NULL,
    name VARCHAR(150) NOT NULL,
    enabled BOOLEAN NOT NULL,
    CONSTRAINT uq_station_stall_id UNIQUE (stall_id, id),
    CONSTRAINT fk_station_stall FOREIGN KEY (stall_id) REFERENCES stall(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE dish (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    stall_id BIGINT NOT NULL,
    name VARCHAR(150) NOT NULL,
    category VARCHAR(150) NOT NULL,
    description VARCHAR(2000) NOT NULL,
    image_url VARCHAR(2048) NOT NULL,
    CONSTRAINT uq_dish_stall_id UNIQUE (stall_id, id),
    CONSTRAINT fk_dish_stall FOREIGN KEY (stall_id) REFERENCES stall(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE dish_variant (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    stall_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    label VARCHAR(150) NOT NULL,
    station_id BIGINT NOT NULL,
    max_batch_qty INT NOT NULL,
    batch_minutes INT NOT NULL,
    enabled BOOLEAN NOT NULL,
    CONSTRAINT uq_variant_stall_id UNIQUE (stall_id, id),
    KEY ix_variant_dish (dish_id, id),
    CONSTRAINT fk_variant_dish FOREIGN KEY (stall_id, dish_id) REFERENCES dish(stall_id, id),
    CONSTRAINT fk_variant_station FOREIGN KEY (stall_id, station_id) REFERENCES station(stall_id, id),
    CONSTRAINT ck_variant_batch CHECK (max_batch_qty > 0 AND batch_minutes > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE menu_item (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    stall_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    variant_id BIGINT NOT NULL,
    unit_price_fen BIGINT NOT NULL,
    quota INT NOT NULL,
    occupied INT NOT NULL DEFAULT 0,
    on_sale BOOLEAN NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT uq_menu_stall_date_variant UNIQUE (stall_id, service_date, variant_id),
    CONSTRAINT fk_menu_variant FOREIGN KEY (stall_id, variant_id) REFERENCES dish_variant(stall_id, id),
    CONSTRAINT ck_menu_quantities CHECK (occupied >= 0 AND quota >= occupied),
    CONSTRAINT ck_menu_price CHECK (unit_price_fen >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Spring Session JDBC 3.5.7 MySQL 表结构，表名统一为小写。
CREATE TABLE spring_session (
    primary_id CHAR(36) NOT NULL PRIMARY KEY,
    session_id CHAR(36) NOT NULL,
    creation_time BIGINT NOT NULL,
    last_access_time BIGINT NOT NULL,
    max_inactive_interval INT NOT NULL,
    expiry_time BIGINT NOT NULL,
    principal_name VARCHAR(100),
    UNIQUE KEY ix_session_id (session_id),
    KEY ix_session_expiry (expiry_time),
    KEY ix_session_principal (principal_name)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

CREATE TABLE spring_session_attributes (
    session_primary_id CHAR(36) NOT NULL,
    attribute_name VARCHAR(200) NOT NULL,
    attribute_bytes BLOB NOT NULL,
    PRIMARY KEY (session_primary_id, attribute_name),
    CONSTRAINT fk_session_attribute FOREIGN KEY (session_primary_id) REFERENCES spring_session(primary_id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;
