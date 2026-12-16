package com.canteen.service;

import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import com.canteen.common.Ids;
import com.canteen.dto.CatalogDTO;
import com.canteen.entity.Schedule.Day;
import com.canteen.exception.ApiException;
import com.canteen.mapper.CapacityMapper;
import com.canteen.mapper.CatalogMapper;
import com.canteen.mapper.CatalogMapper.DishRow;
import com.canteen.mapper.CatalogMapper.VariantRow;
import com.canteen.vo.CatalogVO;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class CatalogService {
    private final CatalogMapper catalog;
    private final CapacityMapper capacity;
    private final ScheduleTransactions transactions;

    public CatalogService(CatalogMapper catalog, CapacityMapper capacity, ScheduleTransactions transactions) {
        this.catalog = catalog;
        this.capacity = capacity;
        this.transactions = transactions;
    }

    public List<CatalogVO.Canteen> canteens(boolean managed) {
        return catalog.canteens(managed);
    }

    @Transactional
    public CatalogVO.Canteen createCanteen(CatalogDTO.NamedResource input) {
        catalog.insertCanteen(input);
        return catalog.canteen(catalog.lastInsertedId());
    }

    @Transactional
    public CatalogVO.Canteen updateCanteen(long id, CatalogDTO.NamedResource input) {
        if (catalog.updateCanteen(id, input) == 0) {
            throw ApiException.notFound();
        }
        return catalog.canteen(id);
    }

    public List<CatalogVO.Stall> stalls(long canteenId, boolean managed) {
        var canteen = require(catalog.canteen(canteenId));
        if (!managed && !canteen.enabled()) {
            throw ApiException.notFound();
        }
        return catalog.stalls(canteenId, managed);
    }

    @Transactional
    public CatalogVO.Stall createStall(long canteenId, CatalogDTO.Stall input) {
        require(catalog.canteen(canteenId));
        catalog.insertStall(canteenId, input);
        return catalog.stall(catalog.lastInsertedId());
    }

    @Transactional
    public CatalogVO.Stall updateStall(long canteenId, long id, CatalogDTO.Stall input) {
        if (catalog.updateStall(canteenId, id, input) == 0) {
            throw ApiException.notFound();
        }
        return catalog.stall(id);
    }

    public List<CatalogVO.Station> stations(long stallId) {
        require(catalog.stall(stallId));
        return catalog.stations(stallId);
    }

    @Transactional
    public CatalogVO.Station createStation(long stallId, CatalogDTO.NamedResource input) {
        require(catalog.lockStall(stallId));
        catalog.insertStation(stallId, input);
        return catalog.station(stallId, catalog.lastInsertedId());
    }

    @Transactional
    public CatalogVO.Station updateStation(long stallId, long id, CatalogDTO.NamedResource input) {
        require(catalog.lockStall(stallId));
        if (catalog.updateStation(stallId, id, input) == 0) {
            throw ApiException.notFound();
        }
        return catalog.station(stallId, id);
    }

    public List<CatalogVO.Dish> dishes(long stallId) {
        require(catalog.stall(stallId));
        var variantsByDish = catalog.variants(stallId).stream().collect(Collectors.groupingBy(VariantRow::dishId));
        return catalog.dishes(stallId).stream()
                .map(dish -> dishView(dish, variantsByDish.getOrDefault(dish.id(), List.of()))).toList();
    }

    @Transactional
    public CatalogVO.Dish createDish(long stallId, CatalogDTO.Dish input) {
        require(catalog.lockStall(stallId));
        catalog.insertDish(stallId, input);
        long id = catalog.lastInsertedId();
        replaceVariants(stallId, id, input.variants(), List.of());
        return dishView(catalog.dish(stallId, id), catalog.dishVariants(stallId, id));
    }

    @Transactional
    public CatalogVO.Dish updateDish(long stallId, long id, CatalogDTO.Dish input) {
        require(catalog.lockStall(stallId));
        if (catalog.updateDish(stallId, id, input) == 0) {
            throw ApiException.notFound();
        }
        replaceVariants(stallId, id, input.variants(), catalog.dishVariants(stallId, id));
        return dishView(catalog.dish(stallId, id), catalog.dishVariants(stallId, id));
    }

    private void replaceVariants(long stallId, long dishId, List<CatalogDTO.Variant> inputs, List<VariantRow> old) {
        var available = old.stream().map(VariantRow::id).collect(Collectors.toSet());
        Set<String> retained = new HashSet<>();
        for (var input : inputs) {
            long stationId = Ids.parse(input.stationId());
            if (catalog.station(stallId, stationId) == null) {
                throw ApiException.invalid("工位不属于当前档口");
            }
            if (input.id() == null) {
                catalog.insertVariant(stallId, dishId, stationId, input);
            } else {
                if (!available.contains(input.id()) || !retained.add(input.id())) {
                    throw ApiException.invalid("菜品规格不存在或重复");
                }
                catalog.updateVariant(stallId, dishId, Ids.parse(input.id()), stationId, input);
            }
        }
        for (var variant : old) {
            if (!retained.contains(variant.id())) {
                try {
                    catalog.deleteVariant(stallId, dishId, Ids.parse(variant.id()));
                } catch (DataIntegrityViolationException ex) {
                    throw ApiException.conflict("已被引用的规格须通过软停用移除");
                }
            }
        }
    }

    public List<CatalogVO.MenuItem> publicMenu(long stallId, LocalDate serviceDate, String category, String keyword) {
        if (!catalog.publicStallExists(stallId)) {
            throw ApiException.notFound();
        }
        return catalog.menu(stallId, serviceDate, category, keyword, true);
    }

    public CatalogVO.MenuItem publicMenuItem(long itemId) {
        return require(catalog.menuItem(itemId, true));
    }

    public List<CatalogVO.MenuItem> managedMenu(long stallId, LocalDate serviceDate) {
        require(catalog.stall(stallId));
        return catalog.menu(stallId, serviceDate, null, null, false);
    }

    @Transactional
    public CatalogVO.MenuItem createMenuItem(long stallId, CatalogDTO.MenuCreate input) {
        // 工位、规格和菜单共用档口锁，避免菜单创建与规格停用交错。
        require(catalog.lockStall(stallId));
        long variantId = Ids.parse(input.variantId());
        if (catalog.enabledVariant(stallId, variantId) == null) {
            throw ApiException.invalid("只能使用本档口已启用的规格");
        }
        int year = input.serviceDate().getYear();
        if (year < 1000 || year > 9999) {
            throw ApiException.invalid("供餐日期超出支持范围");
        }
        transactions.lockDay(new Day(stallId, input.serviceDate()));
        try {
            catalog.insertMenuItem(stallId, variantId, input);
        } catch (DuplicateKeyException ex) {
            throw ApiException.conflict("该规格已加入当日菜单");
        }
        return catalog.menuItem(catalog.lastInsertedId(), false);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CatalogVO.MenuItem updateMenuItem(long stallId, long id, CatalogDTO.MenuUpdate input) {
        var day = new Day(stallId, require(capacity.menuDay(stallId, id)));
        transactions.lock(day, false);
        var current = require(catalog.lockMenuItem(stallId, id));
        if (current.version() != input.version()) {
            throw ApiException.versionConflict();
        }
        if (input.quota() < current.occupied()) {
            throw ApiException.conflict("配额不得低于已占用份数");
        }
        if (catalog.updateMenuItem(stallId, id, input) != 1) {
            throw ApiException.versionConflict();
        }
        return catalog.menuItem(id, false);
    }

    private static CatalogVO.Dish dishView(DishRow dish, List<VariantRow> variants) {
        return new CatalogVO.Dish(dish.id(), dish.stallId(), dish.name(), dish.category(), dish.description(),
                dish.imageUrl(), variants.stream().map(VariantRow::view).toList());
    }

    private static <T> T require(T value) {
        if (value == null) {
            throw ApiException.notFound();
        }
        return value;
    }
}
