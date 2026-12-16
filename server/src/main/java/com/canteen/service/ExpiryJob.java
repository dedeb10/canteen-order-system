package com.canteen.service;

import java.time.Duration;
import java.time.LocalDateTime;
import com.canteen.mapper.CapacityMapper;
import com.canteen.mapper.OrderMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
public class ExpiryJob {
    private static final Logger log = LoggerFactory.getLogger(ExpiryJob.class);
    private final OrderMapper orders;
    private final CapacityMapper capacity;
    private final OrderLifecycle lifecycle;

    public ExpiryJob(OrderMapper orders, CapacityMapper capacity, OrderLifecycle lifecycle) {
        this.orders = orders;
        this.capacity = capacity;
        this.lifecycle = lifecycle;
    }

    @Scheduled(fixedDelay = 1000)
    public void scan() {
        var now = capacity.now();
        var cursor = LocalDateTime.of(1000, 1, 1, 0, 0);
        long lastId = 0;
        // 固定扫描上界，按截止与 ID 游标翻页。异常订单留到下轮重试。
        while (true) {
            var page = orders.due(now, cursor, lastId);
            if (page.isEmpty()) {
                return;
            }
            if (lastId == 0) {
                log.info("待回收订单 {} 笔，最早逾期 {} ms", orders.backlog(now),
                        Duration.between(page.getFirst().holdUntil(), now).toMillis());
            }
            for (var due : page) {
                try {
                    lifecycle.expire(due.id(), ScheduleTransactions.deadline());
                } catch (RuntimeException ex) {
                    log.error("订单 {} 回收失败", due.id(), ex);
                }
            }
            if (page.size() < 100) {
                return;
            }
            cursor = page.getLast().holdUntil();
            lastId = page.getLast().id();
        }
    }
}
