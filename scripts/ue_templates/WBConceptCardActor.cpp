// 关卡白盒 · 概念图 3D UI 立牌（2026-12-22）
#include "WBConceptCardActor.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/SceneComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Math/RotationMatrix.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"
#include "UObject/ConstructorHelpers.h"

AWBConceptCardActor::AWBConceptCardActor()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.bStartWithTickEnabled = true;

	SceneRoot = CreateDefaultSubobject<USceneComponent>(TEXT("SceneRoot"));
	RootComponent = SceneRoot;
	CardPlane = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("CardPlane"));
	CardPlane->SetupAttachment(SceneRoot);
	CardPlane->SetMobility(EComponentMobility::Movable);
	// 3D UI：没有碰撞、不挡路、不投影、不参与导航
	CardPlane->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	CardPlane->SetGenerateOverlapEvents(false);
	CardPlane->SetCanEverAffectNavigation(false);
	CardPlane->SetCastShadow(false);
	CardPlane->bReceivesDecals = false;

	static ConstructorHelpers::FObjectFinder<UStaticMesh> PlaneMesh(TEXT("/Engine/BasicShapes/Plane.Plane"));
	if (PlaneMesh.Succeeded())
	{
		CardPlane->SetStaticMesh(PlaneMesh.Object);
	}

	// 引擎 Plane 默认躺在 XY 面上；先摆成竖直、正面朝本地 +X，这样生成的静态朝向（Actor Yaw）也成立。
	// 材质是双面的，朝玩家时不需要翻转背面。
	CardPlane->SetRelativeRotation(FRotationMatrix::MakeFromZY(FVector::ForwardVector, FVector::UpVector).Rotator());
}

void AWBConceptCardActor::RefreshCard()
{
	if (!CardPlane)
	{
		return;
	}

	CardMID = nullptr;
	if (CardMaterial && CardTexture)
	{
		CardMID = UMaterialInstanceDynamic::Create(CardMaterial, this);
		if (CardMID)
		{
			CardMID->SetTextureParameterValue(TEXT("TextTex"), CardTexture);
			CardPlane->SetMaterial(0, CardMID);
		}
	}

	const float W = FMath::Max(0.001f, WidthCm);
	const float H = FMath::Max(0.001f, HeightCm);
	// /Engine/BasicShapes/Plane 默认 100 x 100 cm；本地 X = 图宽、本地 Y = 图高。
	// 引擎 Plane 的 V 方向与图片上下相反，这里 Y 取负把图翻正（朝玩家时文字不上下颠倒）。
	CardPlane->SetRelativeScale3D(FVector(W / 100.0f, -H / 100.0f, 1.0f));
}

void AWBConceptCardActor::OnConstruction(const FTransform& Transform)
{
	Super::OnConstruction(Transform);
	RefreshCard();
}

void AWBConceptCardActor::BeginPlay()
{
	Super::BeginPlay();
	RefreshCard();
	FacePlayer();
}

void AWBConceptCardActor::FacePlayer()
{
	if (!CardPlane)
	{
		return;
	}
	UWorld* World = GetWorld();
	if (!World)
	{
		return;
	}
	APlayerController* PC = World->GetFirstPlayerController();
	if (!PC || !PC->PlayerCameraManager)
	{
		return;
	}

	const FVector CameraLoc = PC->PlayerCameraManager->GetCameraLocation();
	const FVector Loc = CardPlane->GetComponentLocation();
	FVector ToCamera = CameraLoc - Loc;
	ToCamera.Z = 0.0f;                       // 只绕竖轴：始终竖直，不跟着镜头俯仰 / 翻滚
	if (ToCamera.SizeSquared() < 25.0f)      // 玩家正贴着卡片中心：保持上一帧朝向
	{
		return;
	}
	ToCamera.Normalize();

	// 局部 X = 玩家视角的右手方向（D × Up）、局部 Y = 世界向上、局部 Z = -D。
	// 材质双面，背面照样渲染；这样贴图在玩家眼里不是镜像的。
	CardPlane->SetWorldRotation(FRotationMatrix::MakeFromZY(-ToCamera, FVector::UpVector).Rotator());
}

void AWBConceptCardActor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	FacePlayer();
}
