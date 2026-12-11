package com.canteen.controller.api;

import java.time.LocalDate;
import java.util.List;
import com.canteen.common.Ids;
import com.canteen.common.Result;
import com.canteen.service.CatalogService;
import com.canteen.vo.CatalogVO;
import io.swagger.v3.oas.annotations.Operation;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static org.springframework.format.annotation.DateTimeFormat.ISO.DATE;

@RestController
@RequestMapping("/api/v1")
public class PublicCatalogController {
    private final CatalogService catalog;

    public PublicCatalogController(CatalogService catalog) {
        this.catalog = catalog;
    }

    @Operation(operationId = "listCanteens")
    @GetMapping("/canteens")
    public Result<List<CatalogVO.Canteen>> canteens() {
        return Result.success(catalog.canteens(false));
    }

    @Operation(operationId = "listStalls")
    @GetMapping("/canteens/{canteenId}/stalls")
    public Result<List<CatalogVO.Stall>> stalls(@PathVariable String canteenId) {
        return Result.success(catalog.stalls(Ids.parse(canteenId), false));
    }

    @Operation(operationId = "getMenu")
    @GetMapping("/stalls/{stallId}/menu")
    public Result<List<CatalogVO.MenuItem>> menu(@PathVariable String stallId,
                                                  @RequestParam @DateTimeFormat(iso = DATE) LocalDate serviceDate,
                                                  @RequestParam(required = false) String category,
                                                  @RequestParam(required = false) String keyword) {
        return Result.success(catalog.publicMenu(Ids.parse(stallId), serviceDate, category, keyword));
    }

    @Operation(operationId = "getMenuItem")
    @GetMapping("/menu-items/{menuItemId}")
    public Result<CatalogVO.MenuItem> menuItem(@PathVariable String menuItemId) {
        return Result.success(catalog.publicMenuItem(Ids.parse(menuItemId)));
    }
}
