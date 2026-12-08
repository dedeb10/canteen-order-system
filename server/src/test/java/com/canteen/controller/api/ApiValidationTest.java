package com.canteen.controller.api;

import com.canteen.exception.ApiExceptionHandler;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ApiValidationTest {
    @ParameterizedTest
    @ValueSource(strings = {"{}", "invalid json"})
    void badInputUsesTheContractError(String body) throws Exception {
        MockMvcBuilders.standaloneSetup(new ValidationProbe()).setControllerAdvice(new ApiExceptionHandler())
                .build().perform(post("/probe").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.reason").value("INVALID_INPUT"));
    }

    @Test
    void invalidQueryParameterUsesTheSameError() throws Exception {
        MockMvcBuilders.standaloneSetup(new ValidationProbe()).setControllerAdvice(new ApiExceptionHandler())
                .build().perform(get("/probe").param("quantity", "0"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.data.reason").value("INVALID_INPUT"));
    }

    @TestComponent
    @RestController
    static class ValidationProbe {
        record Input(@NotBlank String value) {}

        @PostMapping("/probe")
        void validate(@Valid @RequestBody Input input) {}

        @GetMapping("/probe")
        void validateQuantity(@RequestParam @Min(1) int quantity) {}
    }
}
