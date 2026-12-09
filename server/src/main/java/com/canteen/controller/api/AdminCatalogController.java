package com.canteen.controller.api;

import java.util.List;
import com.canteen.common.Ids;
import com.canteen.common.Result;
import com.canteen.dto.CatalogDTO;
import com.canteen.service.CatalogService;
import com.canteen.vo.CatalogVO;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/canteens")
public class AdminCatalogController {
    private final CatalogService catalog;

    public AdminCatalogController(CatalogService catalog) {
        this.catalog = catalog;
    }

    @Operation(operationId = "listManagedCanteens")
    @GetMapping
    public Result<List<CatalogVO.Canteen>> canteens() {
        return Result.success(catalog.canteens(true));
    }

    @Operation(operationId = "createCanteens")
    @PostMapping
    public Result<CatalogVO.Canteen> createCanteen(@RequestBody @Valid CatalogDTO.NamedResource input) {
        return Result.success(catalog.createCanteen(input));
    }

    @Operation(operationId = "updateCanteens")
    @PutMapping("/{resourceId}")
    public Result<CatalogVO.Canteen> updateCanteen(@PathVariable String resourceId,
                                                   @RequestBody @Valid CatalogDTO.NamedResource input) {
        return Result.success(catalog.updateCanteen(Ids.parse(resourceId), input));
    }

    @Operation(operationId = "listManagedStalls")
    @GetMapping("/{canteenId}/stalls")
    public Result<List<CatalogVO.Stall>> stalls(@PathVariable String canteenId) {
        return Result.success(catalog.stalls(Ids.parse(canteenId), true));
    }

    @Operation(operationId = "createStalls")
    @PostMapping("/{canteenId}/stalls")
    public Result<CatalogVO.Stall> createStall(@PathVariable String canteenId,
                                               @RequestBody @Valid CatalogDTO.Stall input) {
        return Result.success(catalog.createStall(Ids.parse(canteenId), input));
    }

    @Operation(operationId = "updateStalls")
    @PutMapping("/{canteenId}/stalls/{resourceId}")
    public Result<CatalogVO.Stall> updateStall(@PathVariable String canteenId,
                                               @PathVariable String resourceId,
                                               @RequestBody @Valid CatalogDTO.Stall input) {
        return Result.success(catalog.updateStall(Ids.parse(canteenId), Ids.parse(resourceId), input));
    }
}
