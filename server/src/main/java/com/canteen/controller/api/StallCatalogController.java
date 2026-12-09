package com.canteen.controller.api;

import java.time.LocalDate;
import java.util.List;
import com.canteen.common.Ids;
import com.canteen.common.Result;
import com.canteen.dto.CatalogDTO;
import com.canteen.service.CatalogService;
import com.canteen.vo.CatalogVO;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static org.springframework.format.annotation.DateTimeFormat.ISO.DATE;

@RestController
@RequestMapping("/api/v1/staff/stalls/{stallId}")
public class StallCatalogController {
    private final CatalogService catalog;

    public StallCatalogController(CatalogService catalog) {
        this.catalog = catalog;
    }

    @Operation(operationId = "listManagedStations")
    @GetMapping("/stations")
    public Result<List<CatalogVO.Station>> stations(@PathVariable String stallId) {
        return Result.success(catalog.stations(Ids.parse(stallId)));
    }

    @Operation(operationId = "createStations")
    @PostMapping("/stations")
    public Result<CatalogVO.Station> createStation(@PathVariable String stallId,
                                                    @RequestBody @Valid CatalogDTO.NamedResource input) {
        return Result.success(catalog.createStation(Ids.parse(stallId), input));
    }

    @Operation(operationId = "updateStations")
    @PutMapping("/stations/{resourceId}")
    public Result<CatalogVO.Station> updateStation(@PathVariable String stallId,
                                                    @PathVariable String resourceId,
                                                    @RequestBody @Valid CatalogDTO.NamedResource input) {
        return Result.success(catalog.updateStation(Ids.parse(stallId), Ids.parse(resourceId), input));
    }

    @Operation(operationId = "listManagedDishes")
    @GetMapping("/dishes")
    public Result<List<CatalogVO.Dish>> dishes(@PathVariable String stallId) {
        return Result.success(catalog.dishes(Ids.parse(stallId)));
    }

    @Operation(operationId = "createDishes")
    @PostMapping("/dishes")
    public Result<CatalogVO.Dish> createDish(@PathVariable String stallId,
                                             @RequestBody @Valid CatalogDTO.Dish input) {
        return Result.success(catalog.createDish(Ids.parse(stallId), input));
    }

    @Operation(operationId = "updateDishes")
    @PutMapping("/dishes/{resourceId}")
    public Result<CatalogVO.Dish> updateDish(@PathVariable String stallId,
                                             @PathVariable String resourceId,
                                             @RequestBody @Valid CatalogDTO.Dish input) {
        return Result.success(catalog.updateDish(Ids.parse(stallId), Ids.parse(resourceId), input));
    }

    @Operation(operationId = "listManagedMenuItems")
    @GetMapping("/menu-items")
    public Result<List<CatalogVO.MenuItem>> menuItems(@PathVariable String stallId,
                                                      @RequestParam @DateTimeFormat(iso = DATE) LocalDate serviceDate) {
        return Result.success(catalog.managedMenu(Ids.parse(stallId), serviceDate));
    }

    @Operation(operationId = "createMenuItems")
    @PostMapping("/menu-items")
    public Result<CatalogVO.MenuItem> createMenuItem(@PathVariable String stallId,
                                                     @RequestBody @Valid CatalogDTO.MenuCreate input) {
        return Result.success(catalog.createMenuItem(Ids.parse(stallId), input));
    }

    @Operation(operationId = "updateMenuItems")
    @PutMapping("/menu-items/{resourceId}")
    public Result<CatalogVO.MenuItem> updateMenuItem(@PathVariable String stallId,
                                                     @PathVariable String resourceId,
                                                     @RequestBody @Valid CatalogDTO.MenuUpdate input) {
        return Result.success(catalog.updateMenuItem(Ids.parse(stallId), Ids.parse(resourceId), input));
    }
}
