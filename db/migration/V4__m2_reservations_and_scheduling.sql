-- V3 尚无订单来源。任何非零占用都需先对账，必须在持久 DDL 前停止。
CREATE TEMPORARY TABLE m2_preflight (
    occupied INT NOT NULL,
    CONSTRAINT ck_m2_unexplained_occupancy CHECK (occupied = 0)
);
INSERT INTO m2_preflight SELECT occupied FROM menu_item WHERE occupied <> 0 LIMIT 1;
DROP TEMPORARY TABLE m2_preflight;

ALTER TABLE menu_item ADD UNIQUE KEY uq_menu_day_id (stall_id, service_date, id);

CREATE TABLE stall_day (
    stall_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    PRIMARY KEY (stall_id, service_date),
    CONSTRAINT fk_day_stall FOREIGN KEY (stall_id) REFERENCES stall(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE pickup_slot (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    stall_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    start_at DATETIME NOT NULL,
    end_at DATETIME NOT NULL,
    quota INT NOT NULL,
    occupied INT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    UNIQUE KEY uq_slot_day_id (stall_id, service_date, id),
    KEY ix_slot_start (stall_id, service_date, start_at, id),
    CONSTRAINT fk_slot_day FOREIGN KEY (stall_id, service_date) REFERENCES stall_day(stall_id, service_date),
    CONSTRAINT ck_slot_window CHECK (DATE(start_at) = service_date AND DATE(end_at) = service_date
        AND SECOND(start_at) = 0 AND SECOND(end_at) = 0 AND start_at < end_at),
    CONSTRAINT ck_slot_capacity CHECK (quota > 0 AND occupied BETWEEN 0 AND quota),
    CONSTRAINT ck_slot_flags CHECK (enabled IN (0, 1) AND version >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE station_shift (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    stall_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    station_id BIGINT NOT NULL,
    start_at DATETIME NOT NULL,
    end_at DATETIME NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    UNIQUE KEY uq_shift_day_station (stall_id, service_date, station_id, id),
    KEY ix_shift_start (stall_id, service_date, station_id, start_at, id),
    CONSTRAINT fk_shift_day FOREIGN KEY (stall_id, service_date) REFERENCES stall_day(stall_id, service_date),
    CONSTRAINT fk_shift_station FOREIGN KEY (stall_id, station_id) REFERENCES station(stall_id, id),
    CONSTRAINT ck_shift_window CHECK (DATE(start_at) = service_date AND DATE(end_at) = service_date
        AND SECOND(start_at) = 0 AND SECOND(end_at) = 0 AND start_at < end_at),
    CONSTRAINT ck_shift_version CHECK (version >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE orders (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_no VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    student_id BIGINT NOT NULL,
    stall_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    slot_id BIGINT NOT NULL,
    stall_name_snapshot VARCHAR(150) NOT NULL,
    pickup_location_snapshot VARCHAR(255) NOT NULL,
    state VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    total_fen BIGINT NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL,
    hold_until DATETIME(3) NOT NULL,
    started_at DATETIME(3),
    cancelled_at DATETIME(3),
    cancel_reason VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin,
    UNIQUE KEY uq_order_no (order_no),
    UNIQUE KEY uq_order_day (stall_id, service_date, id),
    KEY ix_order_student (student_id, created_at, id),
    KEY ix_order_student_state (student_id, state, created_at, id),
    KEY ix_order_due (state, hold_until, id),
    KEY ix_order_day_due (stall_id, service_date, state, hold_until, id),
    CONSTRAINT fk_order_student FOREIGN KEY (student_id) REFERENCES account(id),
    CONSTRAINT fk_order_slot FOREIGN KEY (stall_id, service_date, slot_id)
        REFERENCES pickup_slot(stall_id, service_date, id),
    CONSTRAINT ck_order_amount CHECK (total_fen BETWEEN 0 AND 9007199254740991 AND version >= 0),
    CONSTRAINT ck_order_hold CHECK (hold_until > created_at AND hold_until <= created_at + INTERVAL 300 SECOND),
    CONSTRAINT ck_order_state CHECK (state IN ('PENDING_PAYMENT', 'PENDING_PREP', 'PREPARING', 'CANCELLED')
        AND (state = 'PREPARING') = (started_at IS NOT NULL)
        AND (state = 'CANCELLED') = (cancelled_at IS NOT NULL)
        AND (state = 'CANCELLED') = (cancel_reason IS NOT NULL)
        AND (cancel_reason IS NULL OR cancel_reason IN ('USER', 'EXPIRED')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE order_item (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_id BIGINT NOT NULL,
    stall_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    menu_item_id BIGINT NOT NULL,
    variant_id BIGINT NOT NULL,
    name_snapshot VARCHAR(150) NOT NULL,
    spec_snapshot VARCHAR(150) NOT NULL,
    unit_price_fen BIGINT NOT NULL,
    qty INT NOT NULL,
    UNIQUE KEY uq_item_order_menu (order_id, menu_item_id),
    KEY ix_item_menu (menu_item_id, order_id),
    CONSTRAINT fk_item_order FOREIGN KEY (stall_id, service_date, order_id) REFERENCES orders(stall_id, service_date, id),
    CONSTRAINT fk_item_menu FOREIGN KEY (stall_id, service_date, menu_item_id)
        REFERENCES menu_item(stall_id, service_date, id),
    CONSTRAINT fk_item_variant FOREIGN KEY (stall_id, variant_id) REFERENCES dish_variant(stall_id, id),
    CONSTRAINT ck_item_amount CHECK (qty > 0 AND unit_price_fen BETWEEN 0 AND 9007199254740991
        AND unit_price_fen <= 9007199254740991 DIV qty)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE prep_batch (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    stall_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    slot_id BIGINT NOT NULL,
    station_id BIGINT NOT NULL,
    shift_id BIGINT NOT NULL,
    variant_id BIGINT NOT NULL,
    capacity INT NOT NULL,
    batch_minutes INT NOT NULL,
    name_snapshot VARCHAR(150) NOT NULL,
    spec_snapshot VARCHAR(150) NOT NULL,
    plan_start DATETIME NOT NULL,
    plan_end DATETIME NOT NULL,
    state VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    started_at DATETIME(3),
    closed_at DATETIME(3),
    KEY ix_batch_start (stall_id, service_date, station_id, plan_start, id),
    KEY ix_batch_merge (stall_id, service_date, slot_id, variant_id, state, plan_start, id),
    KEY ix_batch_shift (shift_id, state),
    CONSTRAINT fk_batch_slot FOREIGN KEY (stall_id, service_date, slot_id)
        REFERENCES pickup_slot(stall_id, service_date, id),
    CONSTRAINT fk_batch_shift FOREIGN KEY (stall_id, service_date, station_id, shift_id)
        REFERENCES station_shift(stall_id, service_date, station_id, id),
    CONSTRAINT fk_batch_variant FOREIGN KEY (stall_id, variant_id) REFERENCES dish_variant(stall_id, id),
    CONSTRAINT ck_batch_window CHECK (DATE(plan_start) = service_date AND DATE(plan_end) = service_date
        AND SECOND(plan_start) = 0 AND SECOND(plan_end) = 0
        AND TIMESTAMPDIFF(MINUTE, plan_start, plan_end) = batch_minutes),
    CONSTRAINT ck_batch_capacity CHECK (capacity > 0 AND batch_minutes > 0 AND version >= 0),
    CONSTRAINT ck_batch_state CHECK (state IN ('PLANNED', 'STARTED', 'CLOSED')
        AND (state = 'STARTED') = (started_at IS NOT NULL) AND (state = 'CLOSED') = (closed_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE batch_item (
    batch_id BIGINT NOT NULL,
    order_item_id BIGINT NOT NULL,
    qty INT NOT NULL,
    released_at DATETIME(3),
    PRIMARY KEY (batch_id, order_item_id),
    KEY ix_allocation_item (order_item_id, batch_id),
    CONSTRAINT fk_allocation_batch FOREIGN KEY (batch_id) REFERENCES prep_batch(id),
    CONSTRAINT fk_allocation_item FOREIGN KEY (order_item_id) REFERENCES order_item(id),
    CONSTRAINT ck_allocation_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE command_record (
    actor_id BIGINT NOT NULL,
    operation VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash BINARY(32) NOT NULL,
    result_id BIGINT,
    response_json JSON,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (actor_id, operation, request_key),
    CONSTRAINT fk_command_actor FOREIGN KEY (actor_id) REFERENCES account(id),
    CONSTRAINT ck_command_operation CHECK (operation IN ('createOrder','cancelMyOrder','startBatch')),
    CONSTRAINT ck_command_result CHECK ((result_id IS NULL) = (response_json IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
