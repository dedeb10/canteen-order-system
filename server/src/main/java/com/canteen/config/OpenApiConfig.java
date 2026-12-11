package com.canteen.config;

import java.io.IOException;
import java.util.Objects;
import io.swagger.v3.core.util.Json;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.Paths;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;

@Configuration(proxyBeanMethods = false)
public class OpenApiConfig {
    private final OpenAPI release;

    public OpenApiConfig(@Value("classpath:static/openapi/openapi-m1-release.json") Resource contract) throws IOException {
        try (var input = contract.getInputStream()) {
            release = Json.mapper().readValue(input, OpenAPI.class);
        }
    }

    @Bean
    OpenAPI openApi() {
        // 显式设置契约前缀，避免 SpringDoc 用当前请求地址替代 servers。
        return new OpenAPI().servers(release.getServers());
    }

    @Bean
    OpenApiCustomizer m1ReleaseDocumentation() {
        return generated -> {
            var actualPaths = generated.getPaths();
            var releasePaths = new Paths();
            if (actualPaths.size() != release.getPaths().size()) {
                throw new IllegalStateException("Controller 路径数量与 M1 发布契约不一致");
            }
            release.getPaths().forEach((path, documented) -> {
                var servers = documented.getServers() != null ? documented.getServers() : release.getServers();
                String actualPath = servers.getFirst().getUrl().replaceFirst("/$", "") + path;
                var actual = actualPaths.get(actualPath);
                if (actual == null || !actual.readOperationsMap().keySet().equals(documented.readOperationsMap().keySet())) {
                    throw new IllegalStateException("Controller 路径或方法与 M1 发布契约不一致 " + actualPath);
                }
                documented.readOperationsMap().forEach((method, contractOperation) -> {
                    var operation = actual.readOperationsMap().get(method);
                    if (!Objects.equals(operation.getOperationId(), contractOperation.getOperationId())) {
                        throw new IllegalStateException("Controller operationId 与 M1 发布契约不一致 " + actualPath);
                    }
                    operation.setTags(contractOperation.getTags());
                    operation.setSummary(contractOperation.getSummary());
                    operation.setDescription(contractOperation.getDescription());
                    operation.setParameters(contractOperation.getParameters());
                    operation.setRequestBody(contractOperation.getRequestBody());
                    operation.setResponses(contractOperation.getResponses());
                    operation.setSecurity(contractOperation.getSecurity());
                    operation.setExtensions(contractOperation.getExtensions());
                });
                actual.setServers(documented.getServers());
                releasePaths.addPathItem(path, actual);
            });
            generated.setOpenapi(release.getOpenapi());
            generated.setInfo(release.getInfo());
            generated.setSecurity(release.getSecurity());
            generated.setTags(release.getTags());
            generated.setComponents(release.getComponents());
            generated.setPaths(releasePaths);
        };
    }
}
