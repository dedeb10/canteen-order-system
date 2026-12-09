package com.canteen.config;

import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.parameters.HeaderParameter;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;

@Configuration(proxyBeanMethods = false)
public class OpenApiConfig {
    @Bean
    OperationCustomizer csrfHeader() {
        return (operation, handler) -> {
            if (handler.getBeanType().getPackageName().equals("com.canteen.controller.api")
                    && (handler.hasMethodAnnotation(PostMapping.class) || handler.hasMethodAnnotation(PutMapping.class))) {
                operation.addParametersItem(new HeaderParameter().name("X-CSRF-Token").required(true)
                        .schema(new StringSchema()).description("从 GET /api/v1/auth/csrf 领取"));
            }
            return operation;
        };
    }
}
