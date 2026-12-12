FROM maven:3.9.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY backend/pom.xml .
RUN mvn -B dependency:go-offline
COPY backend/src src
RUN mvn -B verify
FROM eclipse-temurin:17-jre-jammy
RUN groupadd --system campus && useradd --system --gid campus campus && mkdir -p /app/uploads && chown campus:campus /app/uploads
WORKDIR /app
COPY --from=build /build/target/campus-repair-0.1.0.jar app.jar
USER campus
EXPOSE 8080
ENTRYPOINT ["java","-Djava.awt.headless=true","-jar","app.jar"]
